import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  History,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Package,
  PlusCircle,
  Scissors,
  Settings,
  User,
  X,
} from 'lucide-react';
import {
  api,
  hydrateNativeToken,
  persistAuthSession,
  setUnauthorizedHandler,
} from './lib/api';
import { hideNativeSplash, registerNativeBackHandler } from './lib/native';
import type { CuttingPlanRecord, EmployeeUser } from './shared/types';
import { ContactUsView } from './components/ContactUsView';
import { DashboardView, type NavSection } from './components/DashboardView';
import { HistoryView } from './components/HistoryView';
import { LoginView } from './components/LoginView';
import { NewPlanWorkflow, type PlanDraftInit } from './components/NewPlanWorkflow';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsView } from './components/SettingsView';
import { StockInventoryView } from './components/StockInventoryView';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-plan', label: 'New Cutting Plan', icon: PlusCircle },
  { id: 'history', label: 'History', icon: History },
  { id: 'stock', label: 'Stock Inventory', icon: Package },
  { id: 'contact', label: 'Contact Us', icon: Mail },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const PAGE_TITLES: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  'new-plan': 'New Cutting Plan',
  history: 'History',
  stock: 'Stock Inventory',
  contact: 'Contact Us',
  settings: 'Settings',
};

export default function App() {
  const [user, setUser] = useState<EmployeeUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [showPublicContact, setShowPublicContact] = useState(false);

  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedHistoryPlanId, setSelectedHistoryPlanId] = useState<number | null>(null);
  const [draftInit, setDraftInit] = useState<PlanDraftInit | null>(null);

  useEffect(() => {
    let mounted = true;

    setUnauthorizedHandler(() => {
      if (!mounted) return;
      setUser(null);
      setActiveNav('dashboard');
      setSelectedHistoryPlanId(null);
      setDraftInit(null);
    });

    (async () => {
      try {
        await hydrateNativeToken();
        const me = await api.getMe();
        if (mounted && me?.user) {
          setUser(me.user);
        }
      } catch {
        // Not signed in or expired session
        await persistAuthSession(null);
      } finally {
        if (mounted) {
          setAuthChecking(false);
          void hideNativeSplash();
        }
      }
    })();

    return () => {
      mounted = false;
      setUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    return registerNativeBackHandler(() => {
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        return true;
      }
      if (!user && showPublicContact) {
        setShowPublicContact(false);
        return true;
      }
      if (selectedHistoryPlanId !== null) {
        setSelectedHistoryPlanId(null);
        return true;
      }
      if (user && activeNav !== 'dashboard') {
        setActiveNav('dashboard');
        return true;
      }
      return false;
    });
  }, [mobileMenuOpen, user, showPublicContact, selectedHistoryPlanId, activeNav]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Clear local session state even if offline
    }
    await persistAuthSession(null);
    setUser(null);
    setShowPublicContact(false);
    setActiveNav('dashboard');
    setSelectedHistoryPlanId(null);
    setDraftInit(null);
  };

  const navigateTo = (section: NavSection) => {
    if (section !== 'history') {
      setSelectedHistoryPlanId(null);
    }
    if (section === 'new-plan' && activeNav !== 'new-plan') {
      setDraftInit(null);
    }
    setActiveNav(section);
    setMobileMenuOpen(false);
  };

  const handleOpenPlanFromDashboard = (planId: number) => {
    setSelectedHistoryPlanId(planId);
    setActiveNav('history');
  };

  const buildRowsFromPlan = (plan: CuttingPlanRecord) => {
    if (plan.extractedRows && plan.extractedRows.length > 0) {
      return plan.extractedRows.map((r, i) => ({
        ...r,
        material: r.material ?? plan.material ?? '',
        profileType: r.profileType ?? plan.productType ?? '',
        sectionDimensions: r.sectionDimensions ?? plan.sectionSize ?? '',
        id: `row_${Date.now()}_${i}`,
        uncertain: false,
        confirmed: true,
      }));
    }
    const flat = (plan.bars ?? []).flatMap((b) =>
      b.pieces.map((p) => ({
        ...p,
        material: p.material ?? b.material ?? plan.material ?? '',
        productType: p.productType ?? b.productType ?? plan.productType ?? '',
        sectionSize: p.sectionSize ?? b.sectionSize ?? plan.sectionSize ?? '',
      }))
    );
    return flat.map((p, i) => ({
      id: `row_${Date.now()}_${i}`,
      material: p.material,
      profileType: p.productType,
      sectionDimensions: p.sectionSize,
      panelCode: p.panelCode,
      lengthMm: p.lengthMm,
      quantity: 1,
      extraCells: p.extraCells,
      uncertain: false,
      confirmed: true,
    }));
  };

  const handleDuplicatePlan = (plan: CuttingPlanRecord) => {
    setDraftInit({
      project: {
        projectName: plan.projectName ? `${plan.projectName} (Copy)` : '',
        projectNumber: plan.projectNumber ? `${plan.projectNumber}-COPY` : '',
        panelSeries: plan.panelSeries ?? '',
        itemName: plan.itemName ?? '',
        clientName: plan.clientName,
        drawingNumber: plan.drawingNumber,
        drawingRevision: plan.drawingRevision,
        projectDate: plan.projectDate || '',
        employeeName: user?.name ?? plan.employeeName,
        visibility: plan.visibility,
      },
      stock: {
        material: plan.material,
        productType: plan.productType,
        sectionSize: plan.sectionSize,
        stockLength: plan.stockLength,
        sawKerf: plan.sawKerf,
        quantityPerRow: plan.quantityPerRow,
        optimizationMode: plan.optimizationMode,
      },
      rows: buildRowsFromPlan(plan),
      sourceColumns: plan.sourceColumns,
      uploadedFileId: plan.uploadedFileId,
      originalFilename: plan.originalFilename,
    });
    setSelectedHistoryPlanId(null);
    setActiveNav('new-plan');
  };

  const handleEditPlan = (plan: CuttingPlanRecord) => {
    setDraftInit({
      editingPlanId: plan.id,
      project: {
        projectName: plan.projectName,
        projectNumber: plan.projectNumber,
        panelSeries: plan.panelSeries ?? '',
        itemName: plan.itemName ?? '',
        clientName: plan.clientName,
        drawingNumber: plan.drawingNumber,
        drawingRevision: plan.drawingRevision,
        projectDate: plan.projectDate,
        employeeName: plan.employeeName,
        visibility: plan.visibility,
      },
      stock: {
        material: plan.material,
        productType: plan.productType,
        sectionSize: plan.sectionSize,
        stockLength: plan.stockLength,
        sawKerf: plan.sawKerf,
        quantityPerRow: plan.quantityPerRow,
        optimizationMode: plan.optimizationMode,
      },
      rows: buildRowsFromPlan(plan),
      sourceColumns: plan.sourceColumns,
      uploadedFileId: plan.uploadedFileId,
      originalFilename: plan.originalFilename,
    });
    setSelectedHistoryPlanId(null);
    setActiveNav('new-plan');
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#0B1F3A] text-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-12 h-12 rounded-lg bg-teal-600 flex items-center justify-center mb-4">
          <Scissors className="w-6 h-6 text-white" />
        </div>
        <div className="text-xs font-bold tracking-[0.18em] text-teal-300 uppercase mb-1">
          BUILT BY THE FOUNDER CIRCLE
        </div>
        <div className="text-xl font-bold tracking-wide">CUTTING PLANNER</div>
        <div className="text-xs text-slate-300 mt-2">Restoring your session...</div>
      </div>
    );
  }

  if (!user) {
    if (showPublicContact) {
      return (
        <div className="min-h-screen bg-slate-100 flex flex-col justify-between overflow-x-clip">
          <OfflineIndicator />
          <header className="bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
              <Scissors className="w-4 h-4 text-teal-700" />
              <span>CUTTING PLANNER</span>
            </div>
            <PWAInstallButton compact />
          </header>
          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <ContactUsView onBack={() => setShowPublicContact(false)} />
          </main>
          <footer className="border-t border-slate-200 bg-white px-4 py-4 text-center text-xs text-slate-500">
            CUTTING PLANNER · Built by THE FOUNDER CIRCLE
          </footer>
        </div>
      );
    }

    return (
      <LoginView
        onAuthenticated={(authUser) => {
          setUser(authUser);
          setShowPublicContact(false);
        }}
        onOpenContact={() => setShowPublicContact(true)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex overflow-x-clip">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
        />
      )}

      {/* Left Navigation Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen bg-[#0B1F3A] text-white flex flex-col justify-between transition-transform duration-200 shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'lg:w-20' : 'w-64'}`}
      >
        <div>
          {/* Brand Logo */}
          <div className="h-16 px-4 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded bg-teal-600 flex items-center justify-center shrink-0">
                <Scissors className="w-4 h-4 text-white" />
              </div>
              {!sidebarCollapsed && (
                <span className="font-bold text-sm tracking-wide truncate">CUTTING PLANNER</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:flex p-1.5 rounded text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 rounded text-slate-300 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Nav Links */}
          <nav className="p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`w-full h-11 px-3 rounded-md flex items-center gap-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Employee Profile & Logout */}
        <div className="p-3 border-t border-white/10 space-y-2">
          <div className="px-3 py-2 flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded bg-white/10 flex items-center justify-center shrink-0">
              <User className="w-4 h-4 text-teal-300" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-medium text-white truncate">{user.name}</div>
                <div className="text-xs text-slate-400 truncate">
                  {user.role === 'ADMIN' ? 'Administrator' : 'Employee'}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleLogout()}
            title={sidebarCollapsed ? 'Logout' : undefined}
            className="w-full h-10 px-3 rounded-md flex items-center gap-3 text-sm font-medium text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Logout</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <OfflineIndicator />

        {/* Top Header */}
        <header className="h-14 sm:h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden h-10 w-10 flex items-center justify-center rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs sm:text-sm font-bold text-[#0B1F3A] tracking-wide whitespace-nowrap shrink-0">
                CUTTING PLANNER
              </span>
              <span className="text-slate-300 hidden xs:inline" aria-hidden="true">
                /
              </span>
              <h1 className="text-xs sm:text-base font-semibold text-slate-700 truncate">
                {PAGE_TITLES[activeNav]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton compact />
            <div className="hidden md:block text-right min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate max-w-[180px]">
                {user.name}
              </div>
              <div className="text-xs text-slate-500">
                {user.role === 'ADMIN' ? 'Administrator' : 'Operator'} ·{' '}
                <span className="font-mono">{user.email}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('new-plan')}
              className="h-10 sm:h-9 px-3.5 sm:px-4 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
            >
              <PlusCircle className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span>New Plan</span>
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8 max-w-[1360px] w-full mx-auto">
          {activeNav === 'dashboard' && (
            <DashboardView
              user={user}
              onNavigate={navigateTo}
              onOpenPlan={handleOpenPlanFromDashboard}
            />
          )}
          {activeNav === 'new-plan' && (
            <NewPlanWorkflow
              user={user}
              draftInit={draftInit}
              onClearDraft={() => setDraftInit(null)}
              onDuplicateFromResult={handleDuplicatePlan}
              onEditFromResult={handleEditPlan}
            />
          )}
          {activeNav === 'history' && (
            <HistoryView
              user={user}
              selectedPlanId={selectedHistoryPlanId}
              onSelectPlanId={setSelectedHistoryPlanId}
              onDuplicate={handleDuplicatePlan}
              onEdit={handleEditPlan}
            />
          )}
          {activeNav === 'stock' && <StockInventoryView user={user} />}
          {activeNav === 'contact' && <ContactUsView user={user} />}
          {activeNav === 'settings' && <SettingsView user={user} />}
        </main>

        {/* Application Footer */}
        <footer className="border-t border-slate-200 bg-white px-4 sm:px-6 lg:px-8 py-4 text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>CUTTING PLANNER</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigateTo('contact')}
              className="font-semibold text-[#0B1F3A] hover:text-teal-700 underline cursor-pointer"
            >
              Contact Us
            </button>
            <span className="text-slate-300">·</span>
            <span>Built by THE FOUNDER CIRCLE</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
