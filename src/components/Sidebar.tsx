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
    `w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
      activeView === view
        ? 'bg-slate-100 text-slate-900'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
    }`;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-[268px] shrink-0">
      {/* Brand header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 shrink-0">
        <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-[family-name:var(--font-display)]">
          Cadence
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary create action */}
      {canAccessStudio && (
        <div className="p-4 border-b border-slate-200">
          <button
            type="button"
            onClick={() => {
              onCreateAgent();
              onCloseMobile();
            }}
            disabled={isCallActive}
            title={isCallActive ? 'End the active call before creating a new agent' : undefined}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            <Plus className="w-4 h-4" />
            New Voice Agent
          </button>
        </div>
      )}

      {/* Navigation views (filtered strictly by user permissions) */}
      <div className="px-3 pt-3 pb-2 border-b border-slate-100">
        <nav aria-label="Workspace navigation" className="space-y-1">
          {canView('operations') && (
            <button
              type="button"
              onClick={() => {
                onChangeView('operations');
                onCloseMobile();
              }}
              className={navBtnClass('operations')}
            >
              <span className="flex items-center gap-2.5">
                <Activity className="w-4 h-4 shrink-0" />
                Live Operations
              </span>
              {liveConcurrentCount > 0 && (
                <span className="text-xs font-mono tabular-nums font-medium text-[#16A34A]">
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
              <span className="flex items-center gap-2.5">
                <Users className="w-4 h-4 shrink-0" />
                Leads &amp; Enquiries
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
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
              <span className="flex items-center gap-2.5">
                <UserSearch className="w-4 h-4 shrink-0" />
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
              <span className="flex items-center gap-2.5">
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                Agent Studio
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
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
              <span className="flex items-center gap-2.5">
                <PhoneCall className="w-4 h-4 shrink-0" />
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
              <span className="flex items-center gap-2.5">
                <Network className="w-4 h-4 shrink-0" />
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
              <span className="flex items-center gap-2.5">
                <IndianRupee className="w-4 h-4 shrink-0" />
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
              <span className="flex items-center gap-2.5">
                <History className="w-4 h-4 shrink-0" />
                Call Recordings
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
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
              <span className="flex items-center gap-2.5">
                <Settings className="w-4 h-4 shrink-0" />
                Settings
              </span>
            </button>
          )}
        </nav>
      </div>

      {/* Search & Saved Agents (only shown when user has Studio access) */}
      {canAccessStudio ? (
        <>
          <div className="px-4 pt-4 pb-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter agents..."
                aria-label="Filter saved voice agents"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white transition-colors"
              />
            </div>
          </div>

          <div className="px-4 pt-2 pb-1.5">
            <span className="text-xs font-medium text-slate-500">Your Agents</span>
          </div>

          <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
            {filteredAgents.length === 0 ? (
              <p className="px-2 py-6 text-xs text-slate-500 text-center">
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
                    className={`w-full text-left flex items-center gap-3 px-2.5 py-2.5 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                      isSelected
                        ? 'bg-[#F1F5F9] text-slate-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <AgentAvatar
                      name={agent.name}
                      avatarUrl={agent.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {agent.name}
                      </div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        {agent.role || 'Custom Voice Agent'}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {agent.voice} ·{' '}
                        {agent.tools.filter((t) => t.enabled).length}{' '}
                        {agent.tools.filter((t) => t.enabled).length === 1
                          ? 'tool'
                          : 'tools'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="flex-1" />
      )}

      {/* Account footer */}
      <div className="p-3 border-t border-slate-200 bg-[#F8F9FA] shrink-0">
        {currentUser ? (
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {currentUser.displayName}
              </div>
              <div className="text-[11px] text-slate-500 truncate capitalize">
                @{currentUser.username} · {currentUser.role}
              </div>
            </div>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="p-2 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-[#DC2626] hover:border-red-200 hover:bg-red-50 transition-colors shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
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
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <Lock className="w-3.5 h-3.5 text-[#2563EB]" />
            Enable Staff Login
          </button>
        ) : null}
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
