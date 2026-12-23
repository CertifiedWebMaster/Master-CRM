import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  Headphones,
  Kanban,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  PhoneCall,
  Settings,
  Shield,
  UserCheck,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { AuthGate } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { UnifiedInboxView } from './components/UnifiedInboxView';
import { GmailInboxView } from './components/GmailInboxView';
import { TeamChatView } from './components/TeamChatView';
import { PowerDialerView } from './components/PowerDialerView';
import { CampaignsView } from './components/CampaignsView';
import { LeadsContactsView } from './components/LeadsContactsView';
import {
  AnalyticsView,
  AutomationsView,
  CalendarView,
  PipelinesView,
  SettingsView,
  SuperAdminView,
  TeamView,
} from './components/SecondaryModules';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AudioCheckPanel } from './components/AudioCheckPanel';
import {
  computeOverallHealth,
  StatusDot,
  type SystemCheckItem,
  SystemStatusModal,
} from './components/SystemStatusModal';
import {
  type AudioCheckSnapshot,
  INITIAL_AUDIO_CHECK_SNAPSHOT,
  isMediaDevicesSupported,
  isWebAudioSupported,
  queryMicrophonePermission,
} from './lib/audioCheck';
import { activeTelecomAdapter, isWithinSendingHours } from './lib/telecom';
import {
  db,
  getAccessToken,
  handleFirestoreError,
  OperationType,
  signInWithGoogleOAuth,
  signOutOmniReach,
  subscribeAuth,
  testConnection,
} from './lib/firebase';
import { ensureUserAndWorkspace, seedSampleWorkspaceData } from './lib/crmService';
import { SUPER_ADMIN_EMAIL } from './lib/presets';
import type {
  Appointment,
  AuditLog,
  AutomationRule,
  Campaign,
  Contact,
  Conversation,
  MessageTemplate,
  NavModule,
  PhoneNumberRecord,
  SuppressionRecord,
  TaskItem,
  Tenant,
  TenantMember,
} from './types/crm';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'warn';
}

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [member, setMember] = useState<TenantMember | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);

  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [dialerContact, setDialerContact] = useState<Contact | null>(null);

  // Live synced Firestore state
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [suppression, setSuppression] = useState<SuppressionRecord[]>([]);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [phoneNumbers, setPhoneNumbers] = useState<PhoneNumberRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);

  // System diagnostics & audio check state
  const [audioSnapshot, setAudioSnapshot] = useState<AudioCheckSnapshot>(INITIAL_AUDIO_CHECK_SNAPSHOT);
  const [showAudioCheckModal, setShowAudioCheckModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [lastHealthCheckAt, setLastHealthCheckAt] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [firestoreHealth, setFirestoreHealth] = useState<{ ok: boolean; latencyMs: number | null; error: string | null }>({
    ok: true,
    latencyMs: null,
    error: null,
  });
  const [apiHealth, setApiHealth] = useState<{
    reachable: boolean;
    aiConfigured: boolean;
    latencyMs: number | null;
    error: string | null;
  }>({
    reachable: true,
    aiConfigured: true,
    latencyMs: null,
    error: null,
  });
  const [chatStatus, setChatStatus] = useState<{
    state: 'idle' | 'ok' | 'error';
    code?: number;
    message: string;
  }>({ state: 'idle', message: '' });
  const [gmailStatus, setGmailStatus] = useState<{
    state: 'idle' | 'ok' | 'error';
    code?: number;
    message: string;
  }>({ state: 'idle', message: '' });
  const [gcalStatus, setGcalStatus] = useState<{
    state: 'idle' | 'ok' | 'error';
    code?: number;
    message: string;
  }>({ state: 'idle', message: '' });
  const [gmailStatus, setGmailStatus] = useState<{
    state: 'idle' | 'ok' | 'error';
    code?: number;
    message: string;
  }>({ state: 'idle', message: '' });
  const [gcalStatus, setGcalStatus] = useState<{
    state: 'idle' | 'ok' | 'error';
    code?: number;
    message: string;
  }>({ state: 'idle', message: '' });

  const [isSeeding, setIsSeeding] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, tone: 'success' | 'error' | 'warn' = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 4500);
  }, []);

  const updateAudioSnapshot = useCallback((next: Partial<AudioCheckSnapshot>) => {
    setAudioSnapshot((prev) => ({ ...prev, ...next }));
  }, []);

  const runSystemHealthChecks = useCallback(async () => {
    setIsCheckingHealth(true);
    try {
      // 1. Firestore probe
      const fsStart = performance.now();
      const fsOk = await testConnection();
      const fsLatency = Math.round(performance.now() - fsStart);
      setFirestoreHealth({
        ok: fsOk,
        latencyMs: fsLatency,
        error: fsOk ? null : 'Firestore client reported offline or unreachable.',
      });

      // 2. Backend API + server-side Gemini key readiness probe
      const apiStart = performance.now();
      try {
        const res = await fetch('/api/health');
        const apiLatency = Math.round(performance.now() - apiStart);
        if (!res.ok) {
          setApiHealth({
            reachable: false,
            aiConfigured: false,
            latencyMs: apiLatency,
            error: `Backend returned HTTP ${res.status}.`,
          });
        } else {
          const data = (await res.json()) as { status?: string; aiConfigured?: boolean };
          setApiHealth({
            reachable: data.status === 'ok',
            aiConfigured: Boolean(data.aiConfigured),
            latencyMs: apiLatency,
            error: null,
          });
        }
      } catch (err) {
        setApiHealth({
          reachable: false,
          aiConfigured: false,
          latencyMs: Math.round(performance.now() - apiStart),
          error: err instanceof Error ? err.message : 'Unable to reach backend API server.',
        });
      }

      // 3. Microphone permission state
      const perm = await queryMicrophonePermission();
      if (perm !== 'unknown') {
        setAudioSnapshot((prev) => ({ ...prev, micPermission: perm }));
      }

      setLastHealthCheckAt(new Date().toISOString());
    } finally {
      setIsCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    runSystemHealthChecks();
    const unsub = subscribeAuth(
      (signedInUser, token) => {
        setUser(signedInUser);
        setAccessToken(token || getAccessToken());
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setTenant(null);
        setMember(null);
        setIsCheckingAuth(false);
      },
    );
    return unsub;
  }, [runSystemHealthChecks]);

  const loadSecondaryCollections = useCallback(async (tenantId: string) => {
    try {
      const [
        campSnap,
        apptSnap,
        taskSnap,
        autoSnap,
        supSnap,
        memSnap,
        numSnap,
        logSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'tenants', tenantId, 'campaigns'), orderBy('updatedAt', 'desc'), limit(40))),
        getDocs(query(collection(db, 'tenants', tenantId, 'appointments'), orderBy('scheduledAt', 'asc'), limit(40))),
        getDocs(query(collection(db, 'tenants', tenantId, 'tasks'), orderBy('updatedAt', 'desc'), limit(50))),
        getDocs(query(collection(db, 'tenants', tenantId, 'automations'), limit(40))),
        getDocs(query(collection(db, 'tenants', tenantId, 'suppression'), limit(100))),
        getDocs(query(collection(db, 'tenants', tenantId, 'members'), limit(50))),
        getDocs(query(collection(db, 'tenants', tenantId, 'phoneNumbers'), limit(20))),
        getDocs(query(collection(db, 'tenants', tenantId, 'auditLogs'), orderBy('createdAt', 'desc'), limit(40))),
      ]);
      setCampaigns(campSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Campaign, 'id'>) })));
      setAppointments(apptSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Appointment, 'id'>) })));
      setTasks(taskSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaskItem, 'id'>) })));
      setAutomations(autoSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AutomationRule, 'id'>) })));
      setSuppression(supSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SuppressionRecord, 'id'>) })));
      setMembers(memSnap.docs.map((d) => d.data() as TenantMember));
      setPhoneNumbers(numSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PhoneNumberRecord, 'id'>) })));
      setAuditLogs(logSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) })));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}`);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setWorkspaceLoading(true);
    ensureUserAndWorkspace({
      uid: user.uid,
      displayName: user.displayName || user.email?.split('@')[0] || 'Workspace Owner',
      email: user.email || '',
      photoUrl: user.photoURL || '',
    })
      .then((res) => {
        if (cancelled) return;
        setTenant(res.tenant);
        setMember(res.member);
        return loadSecondaryCollections(res.tenant.id);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : 'Workspace initialization failed.', 'error');
      })
      .finally(() => {
        if (!cancelled) setWorkspaceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, loadSecondaryCollections, showToast]);

  // Real-time listeners for Contacts, Unified Conversations & Templates (quota-efficient)
  useEffect(() => {
    if (!tenant?.id || !user) return;
    const contactsPath = `tenants/${tenant.id}/contacts`;
    const unsubContacts = onSnapshot(
      query(collection(db, contactsPath), orderBy('updatedAt', 'desc'), limit(100)),
      (snap) => {
        setContacts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Contact, 'id'>) })));
        setFirestoreHealth((prev) => ({ ...prev, ok: true, error: null }));
      },
      (err) => {
        setFirestoreHealth((prev) => ({ ...prev, ok: false, error: err.message }));
        handleFirestoreError(err, OperationType.LIST, contactsPath);
      },
    );

    const convsPath = `tenants/${tenant.id}/conversations`;
    const unsubConvs = onSnapshot(
      query(collection(db, convsPath), orderBy('updatedAt', 'desc'), limit(100)),
      (snap) => {
        setConversations(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, convsPath),
    );

    const templatesPath = `tenants/${tenant.id}/templates`;
    const unsubTemplates = onSnapshot(
      query(collection(db, templatesPath), orderBy('updatedAt', 'desc'), limit(100)),
      (snap) => {
        setTemplates(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MessageTemplate, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, templatesPath),
    );

    return () => {
      unsubContacts();
      unsubConvs();
      unsubTemplates();
    };
  }, [tenant?.id, user?.uid]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const res = await signInWithGoogleOAuth();
      setUser(res.user);
      setAccessToken(res.accessToken);
      showToast('Connected to OmniReach workspace.', 'success');
    } catch (err) {
      console.error('Sign-in failed:', err);
      setAuthNotice('Sign-in was cancelled or blocked. Please allow pop-ups and try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSeedSample = async () => {
    if (!tenant || !user) return;
    setIsSeeding(true);
    try {
      await seedSampleWorkspaceData(tenant, user.uid, member?.displayName || user.displayName || 'Owner');
      setTenant((prev) => (prev ? { ...prev, demoSeeded: true, smsUsageCount: prev.smsUsageCount + 46, callMinutesCount: prev.callMinutesCount + 112 } : prev));
      await loadSecondaryCollections(tenant.id);
      showToast('Loaded sample Florida Roofing leads, campaign, appointment & automations.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load sample data.', 'error');
    } finally {
      setIsSeeding(false);
    }
  };

  const isSuperAdmin = user?.email === SUPER_ADMIN_EMAIL && user?.emailVerified;

  const navItems: { id: NavModule; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'leads', label: 'Leads', icon: UserCheck },
    { id: 'contacts', label: 'Contacts', icon: Users },
    { id: 'communications', label: 'Communications', icon: MessageSquare },
    { id: 'gmail', label: 'Email (Gmail)', icon: Mail },
    { id: 'team_chat', label: 'Team Chat', icon: Users },
    { id: 'dialer', label: 'Dialer', icon: PhoneCall },
    { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
    { id: 'pipelines', label: 'Pipelines', icon: Kanban },
    { id: 'automations', label: 'Automations', icon: Workflow },
    { id: 'calendar', label: 'Calendar', icon: Calendar },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'team', label: 'Team', icon: Users },
    { id: 'settings', label: 'Settings', icon: Settings },
    ...(isSuperAdmin ? [{ id: 'super_admin' as NavModule, label: 'Master Admin', icon: Shield }] : []),
  ];

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen omni-bg-grid flex items-center justify-center">
        <div className="text-sm text-[#00e887] font-mono">Initializing OmniReach...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <ErrorBoundary>
        <AuthGate onSignIn={handleSignIn} isSigningIn={isSigningIn} notice={authNotice} />
      </ErrorBoundary>
    );
  }

  const unreadTotal = conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0);

  // Build real-time Green / Yellow / Red health report with explicit reasons for every Yellow/Red state
  const systemChecks: SystemCheckItem[] = (() => {
    const items: SystemCheckItem[] = [];

    // 1. Network
    items.push({
      id: 'network',
      name: 'Network Connectivity',
      category: 'Infrastructure',
      status: isOnline ? 'green' : 'red',
      summary: isOnline ? 'Browser is online with active connectivity.' : 'Browser reports no internet connection.',
      reasons: isOnline ? [] : ['Device is currently offline. Realtime sync, calling, and AI requests will fail until reconnected.'],
    });

    // 2. Firestore Database
    const fsStatus = !firestoreHealth.ok
      ? 'red'
      : firestoreHealth.latencyMs !== null && firestoreHealth.latencyMs > 1800
        ? 'yellow'
        : 'green';
    items.push({
      id: 'firestore',
      name: 'Firebase Firestore Database',
      category: 'Persistence',
      status: fsStatus,
      metric: firestoreHealth.latencyMs !== null ? `${firestoreHealth.latencyMs} ms` : undefined,
      summary:
        fsStatus === 'green'
          ? 'Real-time listeners synced for contacts, conversations, and templates.'
          : fsStatus === 'yellow'
            ? 'Connected, but database response latency is elevated.'
            : 'Firestore database connection or permission error.',
      reasons:
        fsStatus === 'green'
          ? []
          : fsStatus === 'yellow'
            ? [`Probe latency was ${firestoreHealth.latencyMs} ms (above 1,800 ms threshold).`]
            : [firestoreHealth.error || 'Could not read from Firestore. Check network and security rules.'],
    });

    // 3. Backend API & Gemini AI
    const aiStatus = !apiHealth.reachable
      ? 'red'
      : !apiHealth.aiConfigured
        ? 'yellow'
        : apiHealth.latencyMs !== null && apiHealth.latencyMs > 1500
          ? 'yellow'
          : 'green';
    items.push({
      id: 'backend_ai',
      name: 'Backend API & AI Engine',
      category: 'Server & AI',
      status: aiStatus,
      metric: apiHealth.latencyMs !== null ? `${apiHealth.latencyMs} ms` : undefined,
      summary:
        aiStatus === 'green'
          ? 'Express API server reachable and Gemini AI key configured.'
          : !apiHealth.reachable
            ? 'Backend API health endpoint failed to respond.'
            : !apiHealth.aiConfigured
              ? 'Backend is online, but server AI key is not configured.'
              : 'Backend responded slowly.',
      reasons:
        aiStatus === 'green'
          ? []
          : !apiHealth.reachable
            ? [apiHealth.error || 'GET /api/health failed. Restart the dev server or inspect backend logs.']
            : !apiHealth.aiConfigured
              ? ['GEMINI_API_KEY is missing in server secrets. AI summaries, lead scoring, and reply classification are unavailable.']
              : [`Health endpoint took ${apiHealth.latencyMs} ms.`],
    });

    // 4. Authentication & Session
    const authStatus = !user ? 'red' : !accessToken ? 'yellow' : 'green';
    items.push({
      id: 'auth',
      name: 'Google Authentication',
      category: 'Identity',
      status: authStatus,
      summary: !user
        ? 'Not signed in.'
        : accessToken
          ? `Signed in as ${user.email || user.displayName} with active OAuth session.`
          : `Signed in as ${user.email || user.displayName}, but in-memory Google Workspace token is empty.`,
      reasons:
        authStatus === 'green'
          ? []
          : !user
            ? ['User session is missing. Sign in with Google to access workspace data.']
            : ['After a page refresh, the in-memory Google Workspace token clears for security. Reconnect Google to use Team Chat, Calendar, or Gmail.'],
      actionLabel: authStatus === 'yellow' ? 'Reconnect Google' : undefined,
      actionTarget: authStatus === 'yellow' ? 'reconnect_google' : undefined,
    });

    // 5. Dial Tone & Audio Output
    const webAudioOk = isWebAudioSupported();
    const toneStatus = !webAudioOk
      ? 'red'
      : audioSnapshot.dialToneError
        ? 'red'
        : audioSnapshot.dialToneTested && audioSnapshot.dialToneOk
          ? 'green'
          : 'yellow';
    items.push({
      id: 'audio_output',
      name: 'Dial Tone & Audio Output',
      category: 'Audio Hardware',
      status: toneStatus,
      summary:
        toneStatus === 'green'
          ? 'Dual-tone dial tone (350 Hz + 440 Hz) verified via Web Audio API.'
          : toneStatus === 'red'
            ? 'Audio output test failed or Web Audio API is unavailable.'
            : 'Web Audio API is available, waiting for manual dial tone test.',
      reasons:
        toneStatus === 'green'
          ? []
          : !webAudioOk
            ? ['Browser does not support Web Audio API.']
            : audioSnapshot.dialToneError
              ? [audioSnapshot.dialToneError]
              : ['Dial tone and speakers have not been tested in this session yet.'],
      actionLabel: 'Test Audio & Mic',
      actionTarget: 'audio_check',
    });

    // 6. Microphone & Input Signal
    const mediaOk = isMediaDevicesSupported();
    const micStatus = !mediaOk
      ? 'red'
      : audioSnapshot.micPermission === 'denied' || Boolean(audioSnapshot.micError)
        ? 'red'
        : audioSnapshot.micSignalOk
          ? 'green'
          : 'yellow';
    items.push({
      id: 'microphone',
      name: 'Microphone & Input Level',
      category: 'Audio Hardware',
      status: micStatus,
      metric: audioSnapshot.micPeakPercent > 0 ? `Peak ${audioSnapshot.micPeakPercent}%` : undefined,
      summary:
        micStatus === 'green'
          ? `Microphone verified (${audioSnapshot.micDeviceLabel || 'Default input'}).`
          : micStatus === 'red'
            ? 'Microphone access blocked or unavailable.'
            : 'Microphone permission not yet verified with live signal.',
      reasons:
        micStatus === 'green'
          ? []
          : !mediaOk
            ? ['navigator.mediaDevices.getUserMedia is unsupported in this browser context.']
            : audioSnapshot.micError
              ? [audioSnapshot.micError]
              : audioSnapshot.micPermission === 'denied'
                ? ['Browser denied microphone permission. Enable Microphone in site settings and re-test.']
                : ['Run the Microphone Check and speak briefly to confirm your headset picks up audio.'],
      actionLabel: 'Test Audio & Mic',
      actionTarget: 'audio_check',
    });

    // 7. Telecom & 3-Line Power Dialer
    const voiceNumbers = phoneNumbers.filter((n) => n.voiceEnabled);
    const isSimulator = activeTelecomAdapter.providerName === 'Simulator';
    const dialerStatus =
      phoneNumbers.length === 0 && !isSimulator
        ? 'red'
        : isSimulator || voiceNumbers.length === 0
          ? 'yellow'
          : 'green';
    const dialerReasons: string[] = [];
    if (isSimulator) {
      dialerReasons.push('Running on the Simulated Telecom Adapter. Attach live Telnyx or Twilio carrier credentials in Settings to place real PSTN calls.');
    }
    if (voiceNumbers.length === 0) {
      dialerReasons.push('No voice-enabled phone numbers are registered in this workspace.');
    }
    items.push({
      id: 'telecom_dialer',
      name: 'Telecom & 3-Line Dialer',
      category: 'Communications',
      status: dialerStatus,
      metric: isSimulator ? 'Simulator' : activeTelecomAdapter.providerName,
      summary:
        dialerStatus === 'green'
          ? `Live carrier connected with ${voiceNumbers.length} voice-enabled number(s).`
          : 'Power dialer is operational in simulation mode.',
      reasons: dialerReasons,
      actionLabel: 'Open Dialer',
      actionTarget: 'dialer',
    });

    // 8. SMS / MMS Compliance & Sending Window
    const withinHours = tenant ? isWithinSendingHours(tenant.sendingHoursStart, tenant.sendingHoursEnd) : true;
    const smsNumbers = phoneNumbers.filter((n) => n.smsRegistered);
    const smsReasons: string[] = [];
    if (isSimulator) {
      smsReasons.push('Messages are routed through the local Simulator until a live SMS carrier is configured.');
    }
    if (tenant && !withinHours) {
      smsReasons.push(`Current local time is outside configured sending hours (${tenant.sendingHoursStart}–${tenant.sendingHoursEnd}).`);
    }
    if (smsNumbers.length === 0) {
      smsReasons.push('No A2P 10DLC SMS-registered sender numbers found.');
    }
    const smsStatus = smsReasons.length === 0 ? 'green' : 'yellow';
    items.push({
      id: 'sms_compliance',
      name: 'SMS / MMS & TCPA Compliance',
      category: 'Compliance',
      status: smsStatus,
      metric: `${suppression.length} suppressed`,
      summary:
        smsStatus === 'green'
          ? 'Deterministic STOP gate active, registered numbers ready, and within sending window.'
          : 'Deterministic STOP/DNC gate is active, with carrier or schedule notices.',
      reasons: smsReasons,
      actionLabel: 'Open Settings',
      actionTarget: 'settings',
    });

    // 9. Google Chat Team Messaging
    const gchatStatus =
      chatStatus.state === 'error'
        ? 'red'
        : chatStatus.state === 'ok'
          ? 'green'
          : 'yellow';
    const gchatReasons: string[] = [];
    if (chatStatus.state === 'error') {
      gchatReasons.push(
        chatStatus.code === 404
          ? 'HTTP 404: Google Chat app is not yet configured in Google Cloud Console for this project.'
          : chatStatus.code === 403
            ? 'HTTP 403: Google Chat API requires a Google Workspace Business/Enterprise account.'
            : chatStatus.code === 401
              ? 'HTTP 401: Google OAuth access token expired. Reconnect Google.'
              : chatStatus.message || 'Google Chat API returned an error.',
      );
    } else if (chatStatus.state === 'idle') {
      gchatReasons.push(
        accessToken
          ? 'Not yet verified this session. Open Team Chat to test live Google Chat API connectivity.'
          : 'Reconnect Google to grant an active session token for Google Chat.',
      );
    }
    items.push({
      id: 'google_chat',
      name: 'Google Chat Team Spaces',
      category: 'Workspace',
      status: gchatStatus,
      summary:
        gchatStatus === 'green'
          ? chatStatus.message
          : gchatStatus === 'red'
            ? 'Google Chat API reported an error.'
            : 'Pending live verification.',
      reasons: gchatReasons,
      actionLabel: gchatStatus === 'red' && chatStatus.code === 401 ? 'Reconnect Google' : 'Open Team Chat',
      actionTarget: gchatStatus === 'red' && chatStatus.code === 401 ? 'reconnect_google' : 'team_chat',
    });

    // 10. Gmail Inbox
    items.push({
      id: 'gmail_inbox',
      name: 'Gmail Inbox',
      category: 'Workspace',
      status: gmailStatus.state === 'error' ? 'red' : gmailStatus.state === 'ok' ? 'green' : 'yellow',
      summary:
        gmailStatus.state === 'ok'
          ? gmailStatus.message
          : gmailStatus.state === 'error'
            ? 'Gmail API reported an error.'
            : 'Pending Gmail verification.',
      reasons:
        gmailStatus.state === 'ok'
          ? []
          : gmailStatus.state === 'error'
            ? [gmailStatus.message]
            : [accessToken ? 'Open Email (Gmail) tab to load your real inbox.' : 'Sign in with Google to connect your Gmail inbox.'],
      actionLabel: accessToken ? 'Open Gmail' : 'Reconnect Google',
      actionTarget: accessToken ? 'gmail' : 'reconnect_google',
    });

    // 11. Google Calendar
    items.push({
      id: 'google_calendar',
      name: 'Google Calendar Sync',
      category: 'Workspace',
      status: gcalStatus.state === 'error' ? 'red' : gcalStatus.state === 'ok' ? 'green' : 'yellow',
      summary:
        gcalStatus.state === 'ok'
          ? gcalStatus.message
          : gcalStatus.state === 'error'
            ? 'Google Calendar API reported an error.'
            : 'Pending Calendar verification.',
      reasons:
        gcalStatus.state === 'ok'
          ? []
          : gcalStatus.state === 'error'
            ? [gcalStatus.message]
            : [accessToken ? 'Open Calendar to sync your live Google Calendar events.' : 'Sign in with Google to connect Google Calendar.'],
      actionLabel: accessToken ? 'Open Calendar' : 'Reconnect Google',
      actionTarget: accessToken ? 'calendar' : 'reconnect_google',
    });

    // 12. CRM Workspace Data & Templates
    const activeAutos = automations.filter((a) => a.enabled).length;
    const dataReasons: string[] = [];
    if (!tenant) {
      dataReasons.push('Workspace record is still initializing.');
    } else {
      if (contacts.length === 0) dataReasons.push('No client contacts loaded yet — add a contact or load sample data.');
      if (templates.length === 0) dataReasons.push('No reusable SMS or call script templates created yet.');
    }
    const dataStatus = !tenant ? 'red' : dataReasons.length > 0 ? 'yellow' : 'green';
    items.push({
      id: 'workspace_data',
      name: 'CRM Contacts, Lists & Templates',
      category: 'Workspace',
      status: dataStatus,
      metric: `${contacts.length} contacts · ${templates.length} tpl`,
      summary:
        dataStatus === 'green'
          ? `${contacts.length} contacts, ${templates.length} templates, and ${activeAutos} active automations synced.`
          : 'Workspace is synced but missing starter contacts or templates.',
      reasons: dataReasons,
      actionLabel: contacts.length === 0 ? 'Go to Dashboard' : 'Manage Contacts',
      actionTarget: contacts.length === 0 ? 'dashboard' : 'contacts',
    });

    return items;
  })();

  const overallHealth = computeOverallHealth(systemChecks);

  return (
    <ErrorBoundary>
      <div className="min-h-screen omni-bg-grid text-[#eefbf4] flex">
        {/* Desktop 3D Carbon Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-emerald-500/15 bg-[#040907]/95 backdrop-blur-md">
          <div className="h-16 px-6 flex items-center border-b border-emerald-500/15">
            <span className="font-display text-xl font-bold tracking-tight text-[#eefbf4] whitespace-nowrap">
              Omni<span className="text-[#00e887]">Reach</span>
            </span>
          </div>

          <nav className="flex-1 overflow-y-auto omni-scrollbar p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveModule(item.id)}
                  className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-emerald-500/15 text-[#00e887] border border-emerald-500/35 shadow-[inset_0_1px_0_rgba(167,243,208,0.18)]'
                      : 'text-[#98b4a6] hover:bg-white/[0.04] hover:text-[#eefbf4] border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'communications' && unreadTotal > 0 && (
                    <span className="font-mono text-[11px] font-semibold bg-[#00e887] text-[#02120b] rounded-md px-1.5 py-0.5 omni-tabular">
                      {unreadTotal}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-emerald-500/15 space-y-3">
            <div className="text-xs min-w-0">
              <div className="font-semibold text-[#eefbf4] truncate">
                {user.displayName || user.email}
              </div>
              <div className="text-[#79998a] truncate">{tenant?.name || 'Loading workspace...'}</div>
            </div>
            <button
              type="button"
              onClick={() => signOutOmniReach()}
              className="omni-btn-secondary w-full rounded-xl px-3 py-2 text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-black/75" onClick={() => setMobileMenuOpen(false)} />
            <aside className="relative z-10 w-64 max-w-[80vw] bg-[#040907] border-r border-emerald-500/20 flex flex-col">
              <div className="h-14 px-5 flex items-center justify-between border-b border-emerald-500/15">
                <span className="font-display text-lg font-bold">
                  Omni<span className="text-[#00e887]">Reach</span>
                </span>
                <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-[#98b4a6]">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto p-3 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveModule(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
                        activeModule === item.id ? 'bg-emerald-500/15 text-[#00e887]' : 'text-[#98b4a6]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-16 px-4 lg:px-7 border-b border-emerald-500/15 bg-[#040907]/85 backdrop-blur-md flex items-center justify-between gap-6 sticky top-0 z-30">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden rounded-lg p-2 text-[#98b4a6] hover:bg-white/5"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="text-sm font-medium text-[#98b4a6] truncate whitespace-nowrap">
                {tenant?.name || 'OmniReach'}
                <span aria-hidden="true" className="mx-2 text-[#3f594d]">/</span>
                <span className="text-[#eefbf4] font-semibold capitalize">
                  {activeModule.replace('_', ' ')}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowStatusModal(true)}
                className="omni-btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-2 whitespace-nowrap cursor-pointer"
                title="View All Systems Status"
              >
                <StatusDot level={overallHealth.level} />
                <Activity className="h-3.5 w-3.5 text-[#98b4a6] hidden sm:inline" />
                <span className="hidden sm:inline">
                  {overallHealth.level === 'green'
                    ? 'All Systems Green'
                    : overallHealth.level === 'yellow'
                      ? `${overallHealth.yellowCount} Warning${overallHealth.yellowCount === 1 ? '' : 's'}`
                      : `${overallHealth.redCount} Issue${overallHealth.redCount === 1 ? '' : 's'}`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowAudioCheckModal(true)}
                className="omni-btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                title="Test Dial Tone & Microphone"
              >
                <Headphones className="h-3.5 w-3.5 text-[#00e887]" />
                <span className="hidden md:inline">Test Audio</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveModule('dialer')}
                className="omni-btn-primary rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                <span>3-Line Dialer</span>
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 lg:p-7 max-w-[1600px] w-full mx-auto">
            {workspaceLoading || !tenant ? (
              <div className="omni-surface rounded-2xl p-10 text-center text-sm text-[#98b4a6]">
                Preparing isolated workspace...
              </div>
            ) : activeModule === 'dashboard' ? (
              <DashboardView
                tenant={tenant}
                contacts={contacts}
                conversations={conversations}
                campaigns={campaigns}
                appointments={appointments}
                tasks={tasks}
                automations={automations}
                suppression={suppression}
                members={members}
                phoneNumbers={phoneNumbers}
                auditLogs={auditLogs}
                onNavigate={setActiveModule}
                onOpenConversation={(contactId) => {
                  setSelectedContactId(contactId);
                  setActiveModule('communications');
                }}
                onCallContact={(contact) => {
                  setDialerContact(contact);
                  setActiveModule('dialer');
                }}
                onSeedSample={handleSeedSample}
                isSeeding={isSeeding}
              />
            ) : activeModule === 'leads' || activeModule === 'contacts' ? (
              <LeadsContactsView
                mode={activeModule}
                tenant={tenant}
                userUid={user.uid}
                userName={member?.displayName || user.displayName || 'Owner'}
                contacts={contacts}
                templates={templates}
                onOpenConversation={(contactId) => {
                  setSelectedContactId(contactId);
                  setActiveModule('communications');
                }}
                onCallContact={(contact) => {
                  setDialerContact(contact);
                  setActiveModule('dialer');
                }}
                onToast={showToast}
              />
            ) : activeModule === 'communications' ? (
              <UnifiedInboxView
                tenant={tenant}
                userUid={user.uid}
                userName={member?.displayName || user.displayName || 'Owner'}
                contacts={contacts}
                conversations={conversations}
                templates={templates}
                selectedContactId={selectedContactId}
                onSelectContact={setSelectedContactId}
                onStartCallWithContact={(contact) => {
                  setDialerContact(contact);
                  setActiveModule('dialer');
                }}
                onToast={showToast}
              />
            ) : activeModule === 'gmail' ? (
              <GmailInboxView
                accessToken={accessToken}
                onReconnectGoogle={handleSignIn}
                onToast={showToast}
                onStatusReport={setGmailStatus}
              />
            ) : activeModule === 'gmail' ? (
              <GmailInboxView
                accessToken={accessToken}
                onReconnectGoogle={handleSignIn}
                onToast={showToast}
                onStatusReport={setGmailStatus}
              />
            ) : activeModule === 'team_chat' ? (
              <TeamChatView
                accessToken={accessToken}
                onReconnectGoogle={handleSignIn}
                onToast={showToast}
                onStatusReport={setChatStatus}
              />
            ) : activeModule === 'dialer' ? (
              <PowerDialerView
                tenant={tenant}
                userUid={user.uid}
                userName={member?.displayName || user.displayName || 'Owner'}
                contacts={contacts}
                suppression={suppression}
                templates={templates}
                audioSnapshot={audioSnapshot}
                onUpdateAudioSnapshot={updateAudioSnapshot}
                preselectedContact={dialerContact}
                onClearPreselected={() => setDialerContact(null)}
                onOpenConversation={(contactId) => {
                  setSelectedContactId(contactId);
                  setActiveModule('communications');
                }}
                onToast={showToast}
              />
            ) : activeModule === 'campaigns' ? (
              <CampaignsView
                tenant={tenant}
                userUid={user.uid}
                userName={member?.displayName || user.displayName || 'Owner'}
                contacts={contacts}
                campaigns={campaigns}
                suppression={suppression}
                templates={templates}
                onToast={showToast}
              />
            ) : activeModule === 'pipelines' ? (
              <PipelinesView
                tenant={tenant}
                contacts={contacts}
                onOpenConversation={(contactId) => {
                  setSelectedContactId(contactId);
                  setActiveModule('communications');
                }}
                onToast={showToast}
              />
            ) : activeModule === 'automations' ? (
              <AutomationsView
                tenant={tenant}
                userUid={user.uid}
                automations={automations}
                onRefresh={() => loadSecondaryCollections(tenant.id)}
                onToast={showToast}
              />
            ) : activeModule === 'calendar' ? (
              <CalendarView
                tenant={tenant}
                userUid={user.uid}
                userName={member?.displayName || user.displayName || 'Owner'}
                contacts={contacts}
                appointments={appointments}
                tasks={tasks}
                accessToken={accessToken}
                onReconnectGoogle={handleSignIn}
                onStatusReport={setGcalStatus}
                onRefresh={() => loadSecondaryCollections(tenant.id)}
                onToast={showToast}
              />
            ) : activeModule === 'analytics' ? (
              <AnalyticsView
                tenant={tenant}
                contacts={contacts}
                campaigns={campaigns}
                onToast={showToast}
              />
            ) : activeModule === 'team' ? (
              <TeamView members={members} />
            ) : activeModule === 'settings' ? (
              <SettingsView
                tenant={tenant}
                phoneNumbers={phoneNumbers}
                auditLogs={auditLogs}
                onTenantUpdated={(next) => setTenant((prev) => (prev ? { ...prev, ...next } : prev))}
                onToast={showToast}
              />
            ) : activeModule === 'super_admin' && isSuperAdmin ? (
              <SuperAdminView onToast={showToast} />
            ) : null}
          </main>
        </div>

        {/* All Systems Status Modal */}
        {showStatusModal && (
          <SystemStatusModal
            checks={systemChecks}
            lastCheckedAt={lastHealthCheckAt}
            isChecking={isCheckingHealth}
            onRerunChecks={runSystemHealthChecks}
            onOpenAudioCheck={() => {
              setShowStatusModal(false);
              setShowAudioCheckModal(true);
            }}
            onNavigate={setActiveModule}
            onReconnectGoogle={handleSignIn}
            onClose={() => setShowStatusModal(false)}
          />
        )}

        {/* Standalone Dial Tone & Microphone Check Modal */}
        {showAudioCheckModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
            <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto omni-scrollbar">
              <AudioCheckPanel
                snapshot={audioSnapshot}
                onUpdateSnapshot={updateAudioSnapshot}
                onClose={() => setShowAudioCheckModal(false)}
                onToast={showToast}
              />
            </div>
          </div>
        )}

        {/* Toast Feedback */}
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 max-w-sm">
            <div
              className={`rounded-xl px-4 py-3 text-xs font-medium shadow-2xl border backdrop-blur-md ${
                toast.tone === 'error'
                  ? 'bg-red-950/90 border-red-500/45 text-red-100'
                  : toast.tone === 'warn'
                    ? 'bg-amber-950/90 border-amber-500/45 text-amber-100'
                    : 'bg-[#081c14]/95 border-[#00e887]/45 text-[#d1fae5]'
              }`}
            >
              {toast.message}
            </div>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
