import { useEffect, useState } from 'react';
import {
  Calendar,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PhoneCall,
  Shield,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { clearSession, getStoredUser, getToken } from './api';
import LoginView from './components/LoginView';
import DashboardView from './components/DashboardView';
import LeadDetailPage from './components/LeadDetailPage';
import LeadsView from './components/LeadsView';
import MeetingsView from './components/MeetingsView';
import StaffView from './components/StaffView';
import { ToastProvider } from './components/ToastContext';

const THEME_STORAGE_KEY = 'crm_admin_theme';

function parseRoute(pathname, user) {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  if (!user) {
    return { tab: 'login', leadId: null };
  }
  const leadMatch = clean.match(/^\/leads\/([^/]+)$/);
  if (leadMatch) {
    return { tab: 'leads', leadId: decodeURIComponent(leadMatch[1]) };
  }
  if (clean === '/leads') return { tab: 'leads', leadId: null };
  if (clean === '/meetings') return { tab: 'meetings', leadId: null };
  if (clean === '/staff' && user.role === 'Admin') {
    return { tab: 'staff', leadId: null };
  }
  return { tab: 'dashboard', leadId: null };
}

function routePathFor(tab, leadId = null) {
  if (leadId) return `/leads/${encodeURIComponent(leadId)}`;
  if (tab === 'login') return '/login';
  if (tab === 'leads') return '/leads';
  if (tab === 'meetings') return '/meetings';
  if (tab === 'staff') return '/staff';
  return '/dashboard';
}

function getInitials(name, email) {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function App() {
  const [user, setUser] = useState(() => (getToken() ? getStoredUser() : null));
  const initialRoute = parseRoute(window.location.pathname, user);
  const [tab, setTab] = useState(
    initialRoute.tab === 'login' ? 'dashboard' : initialRoute.tab
  );
  const [selectedLead, setSelectedLead] = useState(() =>
    initialRoute.leadId
      ? { id: initialRoute.leadId, fromTab: 'leads' }
      : null
  );
  const [leadStageFilter, setLeadStageFilter] = useState('All');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState(
    () => localStorage.getItem(THEME_STORAGE_KEY) || 'light'
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    const targetPath = user
      ? routePathFor(tab, selectedLead?.id || null)
      : '/login';
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }
  }, [user]);

  useEffect(() => {
    function handlePopState() {
      const currentUser = getToken() ? getStoredUser() : null;
      const route = parseRoute(window.location.pathname, currentUser);
      if (!currentUser) {
        setUser(null);
        setSelectedLead(null);
        return;
      }
      setTab(route.tab === 'login' ? 'dashboard' : route.tab);
      setSelectedLead(
        route.leadId ? { id: route.leadId, fromTab: 'leads' } : null
      );
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  function navigateTo(nextTab, nextLead = null) {
    setSelectedLead(nextLead);
    setTab(nextTab);
    setMobileMenuOpen(false);
    const nextPath = routePathFor(nextTab, nextLead?.id || null);
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
  }

  function toggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  if (!user) {
    return (
      <ToastProvider>
        <LoginView
          onAuthenticated={() => {
            const authedUser = getStoredUser();
            setUser(authedUser);
            setSelectedLead(null);
            setTab('dashboard');
            setMobileMenuOpen(false);
            window.history.pushState(null, '', '/dashboard');
          }}
        />
      </ToastProvider>
    );
  }

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'leads', label: 'Leads & Pipeline', icon: Users },
    { id: 'meetings', label: 'Meetings', icon: Calendar },
    ...(user.role === 'Admin'
      ? [{ id: 'staff', label: 'Team & Roles', icon: Shield }]
      : []),
  ];

  function handleLogout() {
    clearSession();
    setUser(null);
    setSelectedLead(null);
    setMobileMenuOpen(false);
    window.history.pushState(null, '', '/login');
  }

  function handleOpenStage(stage) {
    setLeadStageFilter(stage);
    navigateTo('leads', null);
  }

  function handleSelectNav(id) {
    if (id === 'leads') setLeadStageFilter('All');
    navigateTo(id, null);
  }

  function handleOpenLead(leadId) {
    navigateTo(tab, { id: leadId, fromTab: tab });
  }

  function handleBackFromLead() {
    const returnTab =
      selectedLead?.fromTab === 'meetings' ? 'meetings' : 'leads';
    navigateTo(returnTab, null);
  }

  return (
    <ToastProvider>
      <div className="app-shell">
        <header className="mobile-topbar">
          <div className="mobile-brand">
            <div className="brand-icon-badge">
              <PhoneCall size={18} />
            </div>
            <div>
              <h2>AI Call CRM</h2>
              <span>Admin Console</span>
            </div>
          </div>
          <div className="mobile-topbar-actions">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              type="button"
              className="mobile-logout-btn"
              onClick={handleLogout}
              aria-label="Sign out"
              title="Sign Out"
            >
              <LogOut size={18} />
            </button>
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={
                mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'
              }
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div
            className="sidebar-backdrop"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`}>
          <div className="sidebar-brand">
            <div className="brand-icon-badge">
              <PhoneCall size={20} />
            </div>
            <div>
              <h2>AI Call CRM</h2>
              <span>Admin Console</span>
            </div>
          </div>

          <nav className="nav-list">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  className={`nav-btn ${tab === item.id ? 'active' : ''}`}
                  onClick={() => handleSelectNav(item.id)}
                >
                  <Icon size={18} />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="sidebar-footer">
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={toggleTheme}
            >
              <span className="theme-toggle-left">
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
              </span>
              <span className="user-role-pill">
                {theme === 'dark' ? 'ON' : 'OFF'}
              </span>
            </button>

            <div className="user-profile-card">
              <div className="user-avatar">
                {getInitials(user.name, user.email)}
              </div>
              <div className="user-meta">
                <div className="user-name-row">
                  <strong>{user.name || 'User'}</strong>
                  {user.role && (
                    <span className="user-role-pill">{user.role}</span>
                  )}
                </div>
                <span className="user-email">{user.email}</span>
              </div>
            </div>
            <button type="button" className="logout-btn" onClick={handleLogout}>
              <LogOut size={16} />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        <main className="main-content">
          <div
            className="main-container page-transition"
            key={selectedLead ? `lead-${selectedLead.id}` : tab}
          >
            {selectedLead ? (
              <LeadDetailPage
                leadId={selectedLead.id}
                backLabel={
                  selectedLead.fromTab === 'meetings'
                    ? 'Back to Meetings'
                    : 'Back to Leads & Pipeline'
                }
                onBack={handleBackFromLead}
              />
            ) : (
              <>
                {tab === 'dashboard' && (
                  <DashboardView onSelectStage={handleOpenStage} />
                )}
                {tab === 'leads' && (
                  <LeadsView
                    initialStage={leadStageFilter}
                    onOpenLead={handleOpenLead}
                  />
                )}
                {tab === 'meetings' && (
                  <MeetingsView onOpenLead={handleOpenLead} />
                )}
                {tab === 'staff' && user.role === 'Admin' && <StaffView />}
              </>
            )}
          </div>
        </main>
      </div>
    </ToastProvider>
  );
}
