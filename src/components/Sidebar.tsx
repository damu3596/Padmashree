import { useState } from 'react';
import {
  Activity,
  History,
  IndianRupee,
  Lock,
  LogOut,
  Network,
  PhoneCall,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  UserSearch,
  Users,
  X,
} from 'lucide-react';
import type { OperatorSessionInfo, VoiceAgent, WorkspaceViewId } from '../types/agent';
import { AgentAvatar } from './AgentAvatar';

export type WorkspaceView = WorkspaceViewId;

interface SidebarProps {
  agents: VoiceAgent[];
  selectedAgentId: string;
  activeView: WorkspaceView;
  allowedViews?: WorkspaceView[];
  currentUser?: OperatorSessionInfo | null;
  authRequired?: boolean;
  leadsCount: number;
  historyCount: number;
  liveConcurrentCount: number;
  isCallActive: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectAgent: (id: string) => void;
  onCreateAgent: () => void;
  onChangeView: (view: WorkspaceView) => void;
  onSignOut?: () => void;
  onOpenLoginSetup?: () => void;
}

export function Sidebar({
  agents,
  selectedAgentId,
  activeView,
  allowedViews,
  currentUser,
  authRequired,
  leadsCount,
  historyCount,
  liveConcurrentCount,
  isCallActive,
  mobileOpen,
  onCloseMobile,
  onSelectAgent,
  onCreateAgent,
  onChangeView,
  onSignOut,
  onOpenLoginSetup,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const canView = (view: WorkspaceView) => {
    if (!allowedViews) return true;
    return allowedViews.includes(view);
  };

  const canAccessStudio = canView('studio');

  const filteredAgents = agents.filter((agent) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      agent.name.toLowerCase().includes(q) ||
      agent.role.toLowerCase().includes(q) ||
      agent.voice.toLowerCase().includes(q)
    );
  });

  const navBtnClass = (view: WorkspaceView) =>
    `w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm font-medium rounded-lg transition-colors duration-120 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1] ${
      activeView === view
        ? 'bg-[#DBE1FF] text-[#1B2D61]'
        : 'text-[#434654] hover:bg-[#F3F3FE] hover:text-[#191B23]'
    }`;

  const countBadgeClass = (isActive: boolean) =>
    `inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums font-mono ${
      isActive
        ? 'bg-white/70 text-[#1B2D61]'
        : 'bg-[#EDEDF8] text-[#434654]'
    }`;

  const sidebarContent = (
    <div className="flex flex-col justify-between h-full bg-white border-r border-[#C3C5D7] w-64 shrink-0">
      <div className="p-4 flex flex-col gap-4 min-h-0 flex-1 overflow-y-auto">
        {/* Brand header */}
        <div className="flex items-center justify-between gap-2 px-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              onChangeView(canView('operations') ? 'operations' : activeView);
              onCloseMobile();
            }}
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1]"
          >
            <span className="w-8 h-8 rounded-lg bg-[#2E3039] text-[#F0F0FB] flex items-center justify-center font-[family-name:var(--font-display)] text-[15px] font-bold shrink-0">
              C
            </span>
            <span className="font-[family-name:var(--font-display)] text-lg font-semibold tracking-tight text-[#191B23] whitespace-nowrap">
              Cadence
            </span>
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#C3C5D7] text-[#434654] hover:bg-[#F3F3FE] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Primary create action */}
        {canAccessStudio && (
          <button
            type="button"
            onClick={() => {
              onCreateAgent();
              onCloseMobile();
            }}
            disabled={isCallActive}
            title={isCallActive ? 'End the active call before creating a new agent' : undefined}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#2E3039] text-[#F0F0FB] hover:bg-[#003FB1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-120 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1]"
          >
            <Plus className="w-4 h-4 shrink-0" />
            New Voice Agent
          </button>
        )}

        {/* Navigation views */}
        <nav aria-label="Workspace navigation" className="flex flex-col gap-1">
          {canView('operations') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('operations');
                onCloseMobile();
              }}
              className={navBtnClass('operations')}
            >
              <span className="flex items-center gap-2">
                <Activity className="w-[18px] h-[18px] shrink-0" />
                Live Operations
              </span>
              {liveConcurrentCount > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#14532D] text-xs font-semibold tabular-nums font-mono">
                  {liveConcurrentCount} live
                </span>
              )}
            </button>
          )}

          {canView('leads') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('leads');
                onCloseMobile();
              }}
              className={navBtnClass('leads')}
            >
              <span className="flex items-center gap-2">
                <Users className="w-[18px] h-[18px] shrink-0" />
                Leads &amp; Enquiries
              </span>
              <span className={countBadgeClass(activeView === 'leads')}>
                {leadsCount}
              </span>
            </button>
          )}

          {canView('customers') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('customers');
                onCloseMobile();
              }}
              className={navBtnClass('customers')}
            >
              <span className="flex items-center gap-2">
                <UserSearch className="w-[18px] h-[18px] shrink-0" />
                Customers
              </span>
            </button>
          )}

          {canView('studio') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('studio');
                onCloseMobile();
              }}
              className={navBtnClass('studio')}
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="w-[18px] h-[18px] shrink-0" />
                Agent Studio
              </span>
              <span className={countBadgeClass(activeView === 'studio')}>
                {agents.length}
              </span>
            </button>
          )}

          {canView('telecmi') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('telecmi');
                onCloseMobile();
              }}
              className={navBtnClass('telecmi')}
            >
              <span className="flex items-center gap-2">
                <PhoneCall className="w-[18px] h-[18px] shrink-0" />
                TeleCMI Phone
              </span>
            </button>
          )}

          {canView('sip_trunk') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('sip_trunk');
                onCloseMobile();
              }}
              className={navBtnClass('sip_trunk')}
            >
              <span className="flex items-center gap-2">
                <Network className="w-[18px] h-[18px] shrink-0" />
                SIP Trunk
              </span>
            </button>
          )}

          {canView('billing') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('billing');
                onCloseMobile();
              }}
              className={navBtnClass('billing')}
            >
              <span className="flex items-center gap-2">
                <IndianRupee className="w-[18px] h-[18px] shrink-0" />
                Usage &amp; Billing
              </span>
            </button>
          )}

          {canView('history') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('history');
                onCloseMobile();
              }}
              className={navBtnClass('history')}
            >
              <span className="flex items-center gap-2">
                <History className="w-[18px] h-[18px] shrink-0" />
                Call Recordings
              </span>
              <span className={countBadgeClass(activeView === 'history')}>
                {historyCount}
              </span>
            </button>
          )}

          {canView('settings') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('settings');
                onCloseMobile();
              }}
              className={navBtnClass('settings')}
            >
              <span className="flex items-center gap-2">
                <Settings className="w-[18px] h-[18px] shrink-0" />
                Settings
              </span>
            </button>
          )}
        </nav>

        {/* Agent filter shown when managing multiple agents */}
        {canAccessStudio && agents.length > 2 && (
          <div className="pt-2 border-t border-[#EDEDF8]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#434654] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter agents..."
                aria-label="Filter saved voice agents"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F3F3FE] border border-[#C3C5D7] rounded-lg text-[#191B23] placeholder:text-[#434654]/70 focus:outline-none focus:border-[#003FB1] focus:bg-white transition-colors"
              />
            </div>
          </div>
        )}
      </div>

      {/* Sidebar Footer: Active Agents + Account */}
      <div className="p-4 border-t border-[#C3C5D7] flex flex-col gap-3 shrink-0 bg-white">
        {canAccessStudio && (
          <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
            <span className="text-xs font-semibold text-[#434654] px-1">
              Your Agents
            </span>
            {filteredAgents.length === 0 ? (
              <p className="px-2 py-2 text-xs text-[#434654]">
                No agents match &ldquo;{searchQuery}&rdquo;.
              </p>
            ) : (
              filteredAgents.map((agent) => {
                const isSelected =
                  activeView === 'studio' && agent.id === selectedAgentId;
                return (
                  <button
                    key={agent.id}
                    type="button"
                    disabled={isCallActive && agent.id !== selectedAgentId}
                    onClick={() => {
                      onSelectAgent(agent.id);
                      onChangeView('studio');
                      onCloseMobile();
                    }}
                    className={`w-full text-left flex items-center justify-between gap-2 px-2 py-2 rounded-lg transition-colors duration-120 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1] ${
                      isSelected
                        ? 'bg-[#DBE1FF] text-[#1B2D61]'
                        : 'bg-[#F3F3FE] hover:bg-[#EDEDF8] text-[#191B23]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <AgentAvatar
                        name={agent.name}
                        avatarUrl={agent.avatarUrl}
                        size="sm"
                      />
                      <span className="text-sm font-medium truncate">
                        {agent.name}
                      </span>
                    </span>
                    <span
                      role="status"
                      aria-label={`${agent.name} online`}
                      className="w-2.5 h-2.5 rounded-full bg-[#15803D] shrink-0"
                    />
                  </button>
                );
              })
            )}
          </div>
        )}

        <div className="pt-3 border-t border-[#C3C5D7] px-1">
          {currentUser ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-[#191B23] truncate font-[family-name:var(--font-display)]">
                  {currentUser.displayName}
                </div>
                <div className="text-xs text-[#434654] truncate capitalize">
                  @{currentUser.username} · {currentUser.role}
                </div>
              </div>
              {onSignOut && (
                <button
                  type="button"
                  onClick={onSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#C3C5D7] bg-white text-[#434654] hover:text-[#BA1A1A] hover:border-[#BA1A1A]/40 hover:bg-[#FFDAD6]/40 transition-colors shrink-0"
                >
                  <LogOut className="w-[18px] h-[18px]" />
                </button>
              )}
            </div>
          ) : !authRequired && onOpenLoginSetup ? (
            <button
              type="button"
              onClick={() => {
                onOpenLoginSetup();
                onCloseMobile();
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#C3C5D7] bg-white text-[#191B23] hover:bg-[#F3F3FE] transition-colors"
            >
              <Lock className="w-3.5 h-3.5 text-[#003FB1]" />
              Enable Staff Login
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex h-full shrink-0">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
