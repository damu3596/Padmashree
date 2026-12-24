"""
Cadence x TeleCMI pipecat-piopiy Voice Agent Worker

Connects OUTBOUND from your server directly to TeleCMI PIOPIY cloud using
PIOPIY_AGENT_ID and PIOPIY_TOKEN — no Asterisk, no port 5060, and no HTTPS
webhooks required.

Run on Python 3.11+:
    pip install -r pipecat-agent/requirements.txt
    python pipecat-agent/agent.py
"""

import os
from typing import Any

import httpx
from dotenv import load_dotenv
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.frames.frames import LLMRunFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.runner import PipelineRunner
from pipecat.pipeline.task import PipelineTask
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
    LLMUserAggregatorParams,
)
from pipecat.services.google.gemini_live.llm import GeminiLiveLLMService
from pipecat_piopiy import PiopiyCallControl, PiopiyRunner, piopiy_tools
from pipecat_piopiy.processors import PiopiyEventsProcessor

load_dotenv()

CADENCE_HTTP_URL = os.getenv("CADENCE_HTTP_URL", "http://127.0.0.1:3000").rstrip("/")
SIP_BRIDGE_TOKEN = os.getenv("SIP_BRIDGE_TOKEN", "").strip()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or ""
GEMINI_LIVE_MODEL = os.getenv("GEMINI_LIVE_MODEL", "gemini-4-live").strip()
TRANSFER_NUMBER = os.getenv("PIOPIY_TRANSFER_NUMBER", "").strip()
TRANSFER_CALLER_ID = os.getenv("PIOPIY_CALLER_ID", "").strip() or os.getenv(
    "TELECMI_PHONE_NUMBER", ""
).strip()

DEFAULT_PROMPT = (
    "You are Priya, a warm, concise voice concierge for Sri Padmavathi Press. "
    "Greet the caller politely, answer questions clearly, and assist with wedding "
    "invitations, printing enquiries, and scheduling callbacks."
)


async def fetch_agent_config() -> dict[str, Any]:
    """Fetch the currently bound voice agent persona from Cadence if running locally."""
    headers: dict[str, str] = {}
    if SIP_BRIDGE_TOKEN:
        headers["X-SIP-Bridge-Token"] = SIP_BRIDGE_TOKEN
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            res = await client.get(
                f"{CADENCE_HTTP_URL}/api/piopiy/worker/config",
                headers=headers,
            )
            if res.status_code == 200:
                data = res.json()
                if isinstance(data, dict):
                    return data
    except Exception as exc:
        print(f"[pipecat-piopiy] Using fallback agent config ({exc})")
    return {
        "name": "Priya",
        "voice": "Kore",
        "systemPrompt": DEFAULT_PROMPT,
        "greeting": "Hello, thank you for calling Sri Padmavathi Press. How may I help you today?",
        "outboundGreeting": "Hello, this is Priya calling from Sri Padmavathi Press. Do you have a quick moment?",
    }


async def bot(transport, call) -> None:
    if not GEMINI_API_KEY:
        raise RuntimeError("Missing GEMINI_API_KEY (or GOOGLE_API_KEY) in environment.")

    agent_cfg = await fetch_agent_config()
    direction = getattr(call, "direction", "inbound") or "inbound"
    system_prompt = str(agent_cfg.get("systemPrompt") or DEFAULT_PROMPT).strip()
    voice_name = str(agent_cfg.get("voice") or "Kore").strip() or "Kore"
    greeting = str(
        agent_cfg.get("outboundGreeting")
        if direction == "outbound" and agent_cfg.get("outboundGreeting")
        else agent_cfg.get("greeting") or ""
    ).strip()

    if greeting:
        system_prompt = f"{system_prompt}\n\nOpen the call by saying: \"{greeting}\""

    control = PiopiyCallControl(call)
    tool_kwargs: dict[str, Any] = {}
    if TRANSFER_NUMBER:
        tool_kwargs["transfer_number"] = TRANSFER_NUMBER
    if TRANSFER_CALLER_ID:
        tool_kwargs["transfer_caller_id"] = TRANSFER_CALLER_ID
    tools = piopiy_tools(control, **tool_kwargs)

    llm = GeminiLiveLLMService(
        api_key=GEMINI_API_KEY,
        settings=GeminiLiveLLMService.Settings(
            model=GEMINI_LIVE_MODEL,
            voice=voice_name,
            system_instruction=system_prompt,
        ),
    )

    context = LLMContext(
        messages=[{"role": "system", "content": system_prompt}],
        tools=tools.schemas,
    )
    aggregators = LLMContextAggregatorPair(
        context,
        user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer()),
    )

    pipeline = Pipeline(
        [
            transport.input(),
            PiopiyEventsProcessor(call),
            aggregators.user(),
            llm,
            transport.output(),
            aggregators.assistant(),
        ]
    )

    task = PipelineTask(pipeline)

    @transport.event_handler("on_first_participant_joined")
    async def on_caller_joined(_t, _participant_id):
        await task.queue_frames([LLMRunFrame()])

    @transport.event_handler("on_participant_left")
    async def on_caller_left(_t, _participant_id, _reason):
        await task.cancel()

    await PipelineRunner(handle_sigint=False).run(task)


if __name__ == "__main__":
    print("[pipecat-piopiy] Starting TeleCMI PIOPIY worker (outbound connection, no SIP port 5060 needed)...")
    PiopiyRunner().run(bot)
