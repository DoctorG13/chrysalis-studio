import { useEffect, useMemo, useState } from "react";

import AppShell from "./components/layout/AppShell";
import Sidebar from "./components/layout/Sidebar";
import Header from "./components/layout/Header";
import LoginPage from "./components/auth/LoginPage";

import StudioPage from "./pages/StudioPage";
import PeoplePage from "./pages/PeoplePage";
import GarmentsPage from "./pages/GarmentsPage";
import CalendarPage from "./pages/CalendarPage";
import FinancePage from "./pages/FinancePage";
import ReportsPage from "./pages/ReportsPage";
import SettingsPage from "./pages/SettingsPage";
import LabourSettingsPanel from "./components/settings/LabourSettingsPanel";
import BackupTransferPanel from "./components/settings/BackupTransferPanel";
import GarmentSchedulePanel from "./components/garments/GarmentSchedulePanel";
import BizzibuddiLandingPage from "./pages/BizzibuddiLandingPage";
import BizzibuddiAccountPage from "./pages/BizzibuddiAccountPage";

import ClientWorkspace from "./components/clients/ClientWorkspace";
import JobsWorkspace from "./components/jobs/JobsWorkspace";
import SlidePanel from "./components/common/SlidePanel";
import BizziBuddiLogo from "./components/common/BizziBuddiLogo";
import BuddiAssistant from "./components/common/DonnaAssistant";

import {
  ChrysalisProvider,
  useChrysalis,
} from "./context/ChrysalisProvider";
import { searchStudio } from "./utils/search";

const DEFAULT_BRANDING = {
  businessName: "Your Business",
  ownerName: "Your Name",
  logo: "",
  slogan: "",
  primaryColour: "#8B1E3F",
  secondaryColour: "#2F3A3F",
  accentColour: "#C96A83",
};

const DEMO_BRANDING = {
  businessName: "Demo Workspace",
  ownerName: "Demo User",
  logo: "",
  slogan: "Explore bizzibuddi with sample data.",
  primaryColour: "#8B1E3F",
  secondaryColour: "#2F3A3F",
  accentColour: "#C96A83",
};

function getStoredSettings() {
  try {
    const stored = window.localStorage.getItem("chrysalisSettings");
    if (!stored) return null;
    return JSON.parse(stored);
  } catch {
    return null;
  }
}

function getBrandingFromSettings(settings) {
  const business = settings?.business || {};

  return {
    businessName: business.businessName?.trim() || DEFAULT_BRANDING.businessName,
    ownerName: business.ownerName?.trim() || DEFAULT_BRANDING.ownerName,
    logo: business.logo || DEFAULT_BRANDING.logo,
    slogan: business.slogan?.trim() || DEFAULT_BRANDING.slogan,
    primaryColour: business.primaryColour || DEFAULT_BRANDING.primaryColour,
    secondaryColour: business.secondaryColour || DEFAULT_BRANDING.secondaryColour,
    accentColour: business.accentColour || DEFAULT_BRANDING.accentColour,
  };
}

function getInitialBranding() {
  return {
    ...DEFAULT_BRANDING,
    ...getBrandingFromSettings(getStoredSettings()),
  };
}

function AuthenticationGate({ children }) {
  const [status, setStatus] = useState("checking");
  const [user, setUser] = useState(null);

  useEffect(() => {
    let active = true;

    async function checkAuthentication() {
      try {
        const response = await fetch("/api/auth/me", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });

        if (!active) return;

        if (!response.ok) {
          setUser(null);
          setStatus("unauthenticated");
          return;
        }

        const payload = await response.json();
        setUser(payload?.user || null);
        setStatus("authenticated");
      } catch (error) {
        console.error("Unable to verify Chrysalis authentication.", error);
        if (active) setStatus("error");
      }
    }

    checkAuthentication();

    return () => {
      active = false;
    };
  }, []);

  if (status === "checking") {
    return (
      <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#F7F5F2", color: "#2F3A3F", fontSize: 14 }}>
        Checking secure access...
      </main>
    );
  }

  if (status === "error") {
    return (
      <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, boxSizing: "border-box", background: "#F7F5F2", color: "#2F3A3F" }}>
        <div style={{ width: "100%", maxWidth: 430, padding: 28, background: "#FFFFFF", border: "1px solid #E8E8E8", borderRadius: 16, textAlign: "center", boxShadow: "0 18px 50px rgba(47,58,63,.08)" }}>
          <div style={{ fontSize: 36, marginBottom: 12 }}>ðŸ¦‹</div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Chrysalis Studio</h1>
          <p style={{ color: "#6B7478", lineHeight: 1.5 }}>
            Secure access could not be verified. Please refresh the page and try again.
          </p>
          <button type="button" onClick={() => window.location.reload()} style={{ marginTop: 8, minHeight: 44, padding: "0 18px", border: "none", borderRadius: 10, background: "#8B1E3F", color: "#FFFFFF", fontWeight: 700, cursor: "pointer" }}>
            Try Again
          </button>
        </div>
      </main>
    );
  }

  if (status === "unauthenticated") {
    return (
      <LoginPage
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
          setStatus("authenticated");
        }}
      />
    );
  }

  return children(user);
}

function ChrysalisApplication({ authenticatedUser }) {
  const [currentPage, setCurrentPage] = useState("studio");
  const [searchQuery, setSearchQuery] = useState("");
  const [branding, setBranding] = useState(getInitialBranding);
  const [calendarFocusRequest, setCalendarFocusRequest] = useState(0);
  const [navigationRequest, setNavigationRequest] = useState(null);
  const [isDonnaOpen, setIsDonnaOpen] = useState(false);

  const {
    clients,
    jobs,
    appointments,
    setClients,
    createJob,
    updateJob,
    deleteJob,
    createAppointment,
    updateAppointment,
    deleteAppointment,
    showWorkspace,
    selectedClient,
    selectedJobId,
    closeWorkspace,
    openJob,
    isDemoMode,
    toggleDemoMode,
  } = useChrysalis();

  const displayBranding = isDemoMode ? DEMO_BRANDING : branding;

  const searchResults = useMemo(
    () => searchStudio(searchQuery, clients, jobs),
    [searchQuery, clients, jobs]
  );

  useEffect(() => {
    let cancelled = false;

    async function loadBranding() {
      try {
        const response = await fetch("/api/settings", {
          credentials: "same-origin",
          cache: "no-store",
        });

        if (!response.ok) return;

        const payload = await response.json();
        if (cancelled) return;

        const nextBranding = getBrandingFromSettings(payload?.settings);
        setBranding(nextBranding);

        try {
          window.localStorage.setItem("chrysalisSettings", JSON.stringify(payload?.settings || {}));
        } catch {
          // Database remains the source of truth.
        }
      } catch {
        // Local branding remains available.
      }
    }

    loadBranding();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (currentPage !== "calendar" || !calendarFocusRequest) return undefined;

    let frameOne = 0;
    let frameTwo = 0;

    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(() => {
        const navigation = document.querySelector('[aria-label="Calendar section navigation"]');
        const calendarSection = navigation?.nextElementSibling?.nextElementSibling;

        if (calendarSection) {
          calendarSection.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(frameOne);
      window.cancelAnimationFrame(frameTwo);
    };
  }, [currentPage, calendarFocusRequest]);

  useEffect(() => {
    function handleKeyboardShortcut(event) {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;

      const target = event.target;
      const tagName = target?.tagName?.toLowerCase();

      if (
        tagName === "input" ||
        tagName === "textarea" ||
        tagName === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      const shortcut = event.shiftKey ? `shift+${key}` : key;

      const shortcuts = {
        s: "studio",
        p: "people",
        j: "jobs",
        g: "garments",
        c: "calendar",
        f: "finance",
        r: "reports",
        "shift+s": "settings",
      };

      const nextPage = shortcuts[shortcut];
      if (!nextPage) return;

      event.preventDefault();
      setSearchQuery("");
      closeWorkspace();
      setCurrentPage(nextPage);

      if (nextPage === "calendar") {
        setCalendarFocusRequest((value) => value + 1);
      }
    }

    window.addEventListener("keydown", handleKeyboardShortcut);

    return () => {
      window.removeEventListener("keydown", handleKeyboardShortcut);
    };
  }, [closeWorkspace]);

  function handleSettingsSaved(nextSettings) {
    const nextBranding = getBrandingFromSettings(nextSettings);
    setBranding(nextBranding);

    try {
      window.localStorage.setItem("chrysalisSettings", JSON.stringify(nextSettings));
    } catch {
      // Database remains the source of truth.
    }
  }

  function handleSidebarNavigation(subItem) {
    const nextPage = subItem?.page || "studio";

    setSearchQuery("");
    closeWorkspace();
    setCurrentPage(nextPage);
    setNavigationRequest({
      ...subItem,
      token: Date.now(),
    });
  }

  function handleJobFinanceAction({ action, job }) {
    if (!job) return;
    closeWorkspace();
    setCurrentPage("finance");
    setNavigationRequest({ page: "finance", action, jobId: job.id, token: Date.now() });
  }

  function handleNotificationJob(client, job) {
    if (!job) return;

    const resolvedClient =
      client ||
      clients.find((candidate) => String(candidate.id) === String(job.clientId));

    if (resolvedClient) {
      openJob(resolvedClient, job.id);
    }
  }

  function handleNotificationCalendar() {
    setCalendarFocusRequest((value) => value + 1);
    setCurrentPage("calendar");
  }

  function handleOpenScheduleJob(job) {
    handleNotificationJob(null, job);
  }

  function renderPage() {
    switch (currentPage) {
      case "people":
        return <PeoplePage clients={clients} setClients={setClients} navigation={navigationRequest} />;
      case "jobs":
        return (
          <JobsWorkspace
            jobs={jobs}
            clients={clients}
            updateJob={updateJob}
            deleteJob={deleteJob}
            onClose={() => setCurrentPage("studio")}
            navigation={navigationRequest}
            onFinanceAction={handleJobFinanceAction}
          />
        );
      case "garments":
        return (
          <>
            <GarmentSchedulePanel
              clients={clients}
              jobs={jobs}
              onOpenJob={handleOpenScheduleJob}
            />
            <GarmentsPage clients={clients} jobs={jobs} navigation={navigationRequest} />
          </>
        );
      case "calendar":
        return <CalendarPage clients={clients} jobs={jobs} navigation={navigationRequest} />;
      case "finance":
        return <FinancePage clients={clients} jobs={jobs} navigation={navigationRequest} />;
      case "reports":
        return <ReportsPage clients={clients} jobs={jobs} navigation={navigationRequest} />;
      case "settings":
        return (
          <>
            <BackupTransferPanel />
            <LabourSettingsPanel />
            <SettingsPage
              onSettingsSaved={handleSettingsSaved}
              isDemoMode={isDemoMode}
              onToggleDemo={toggleDemoMode}
              onStartFresh={async () => {
                await setClients([]);

                const response = await fetch("/api/clients", {
                  credentials: "same-origin",
                  cache: "no-store",
                });

                if (!response.ok) {
                  throw new Error("Unable to verify the fresh workspace.");
                }

                const payload = await response.json();

                if (Array.isArray(payload?.clients) && payload.clients.length > 0) {
                  throw new Error("Some client records could not be removed.");
                }
              }}
              onClose={() => setCurrentPage("studio")}
              navigation={navigationRequest}
            />
          </>
        );
      case "studio":
      default:
        return (
          <StudioPage
            clients={clients}
            jobs={jobs}
            setClients={setClients}
            createJob={createJob}
            updateJob={updateJob}
            deleteJob={deleteJob}
            searchQuery={searchQuery}
            searchResults={searchResults}
            onClearSearch={() => setSearchQuery("")}
            onOpenCalendar={() => setCurrentPage("calendar")}
            onJobFinanceAction={handleJobFinanceAction}
            ownerName={displayBranding.ownerName}
          />
        );
    }
  }

  const pageTitle =
    currentPage === "people"
      ? "People"
      : currentPage === "jobs"
        ? "Jobs"
        : currentPage === "garments"
          ? "Garments"
          : currentPage === "calendar"
            ? "Calendar"
            : currentPage === "finance"
              ? "Finance"
              : currentPage === "reports"
                ? "Reports"
                : currentPage === "settings"
                  ? "Settings"
                  : displayBranding.businessName;

  return (
    <AppShell
      branding={displayBranding}
      sidebar={
        <Sidebar
          currentPage={currentPage}
          setCurrentPage={setCurrentPage}
          branding={displayBranding}
          onNavigate={handleSidebarNavigation}
        />
      }
      header={
        <Header
          title={pageTitle}
          user={authenticatedUser?.username || displayBranding.ownerName}
          searchQuery={searchQuery}
          searchResults={searchResults}
          onSearch={setSearchQuery}
          branding={displayBranding}
          isDemoMode={isDemoMode}
          onToggleDemo={toggleDemoMode}
          clients={clients}
          jobs={jobs}
          appointments={appointments}
          onOpenJob={handleNotificationJob}
          onOpenCalendar={handleNotificationCalendar}
        />
      }
    >
      {renderPage()}

      <BuddiAssistant
        open={isDonnaOpen}
        onClose={() => setIsDonnaOpen(false)}
        currentPage={currentPage}
        clients={clients}
        jobs={jobs}
        onNavigate={(page, label) => {
          setIsDonnaOpen(false);
          handleSidebarNavigation({ page, label: label || page });
        }}
      />

      <style>{`
        @keyframes buddiLauncherPulse {
          0%, 100% { box-shadow: 0 10px 28px rgba(15,45,74,.22), 0 0 0 0 rgba(0,180,219,.24); }
          50% { box-shadow: 0 12px 32px rgba(15,45,74,.28), 0 0 0 10px rgba(0,180,219,0); }
        }
        @media (prefers-reduced-motion: reduce) { .buddi-launcher { animation: none !important; } }
      `}</style>
      <button
        type="button"
        aria-label="Open Buddi assistant"
        onClick={() => setIsDonnaOpen((value) => !value)}
        className="buddi-launcher"
        style={{
          position: "fixed",
          right: 24,
          bottom: 24,
          zIndex: 1200,
          minWidth: 132,
          height: 58,
          padding: "0 17px",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 9,
          border: "2px solid #FFFFFF",
          borderRadius: 30,
          background: "linear-gradient(135deg, #0F2D4A 0%, #2563EB 72%, #00B4DB 100%)",
          color: "#FFFFFF",
          fontSize: 15,
          fontWeight: 900,
          boxShadow: "0 10px 28px rgba(47,58,63,.22)",
          cursor: "pointer",
          animation: isDonnaOpen ? "none" : "buddiLauncherPulse 3s infinite",
        }}
      >
        <BizziBuddiLogo size={32} dark showWordmark={false} />
        <span>Ask Buddi</span>
      </button>

      <SlidePanel open={showWorkspace} onClose={closeWorkspace}>
        <ClientWorkspace
          client={selectedClient}
          clients={clients}
          jobs={jobs}
          setClients={setClients}
          createJob={createJob}
          updateJob={updateJob}
          deleteJob={deleteJob}
          appointments={appointments}
          createAppointment={createAppointment}
          updateAppointment={updateAppointment}
          deleteAppointment={deleteAppointment}
          initialJobId={selectedJobId}
          onClose={closeWorkspace}
        />
      </SlidePanel>
    </AppShell>
  );
}

export default function App() {
  const pathname = window.location.pathname.replace(/\/$/, "") || "/";

  if (pathname === "/bizzibuddi/account") {
    return <BizzibuddiAccountPage />;
  }
  if (
    pathname === "/" ||
    pathname === "/bizzibuddi" ||
    pathname.startsWith("/bizzibuddi/")
  ) {
    return <BizzibuddiLandingPage />;
  }

  return (
    <AuthenticationGate>
      {(authenticatedUser) => (
        <ChrysalisProvider>
          <ChrysalisApplication authenticatedUser={authenticatedUser} />
        </ChrysalisProvider>
      )}
    </AuthenticationGate>
  );
}
