import { CommonModule, Location } from '@angular/common';
import { Component, computed, ElementRef, HostListener, inject, signal, ViewChild } from '@angular/core';
import { NavigationEnd, Router, RouterModule, RouterOutlet } from '@angular/router';
import { Subscription } from 'rxjs';
import { DashboardSidebarState } from '../../services/dashboard-sidebar-state.service';
import { DeviceService } from '../../services/device.service';
import { AccountUsage } from '../../components/account-usage/account-usage';
import { AuthService } from '../../auth/auth.service';
import { RoleService } from '../../services/role.service';
import { environment } from '../../../environments/environment';
import { NotificationApiService, type BackendNotification } from '../../api/notification-api.service';
import { NotificationRealtimeService } from '../../services/notification-realtime.service';
import { AccountStateService } from '../../services/account-state.service';
import { CreditTopupComponent } from '../../components/credit-topup/credit-topup';
import { PageTutorialLauncher } from '../../components/teacher/page-tutorial/page-tutorial';
import { KeepTrialPrompt } from '../../components/keep-trial-prompt/keep-trial-prompt';
import { PageTutorial, sameTutorials, tutorialsFor } from '../../components/teacher/page-tutorial/page-tutorials';

function decodeJwtPayload(token: string): any | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const payload = parts[1];
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

@Component({
  selector: 'app-dashboard-layout',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterModule, AccountUsage, CreditTopupComponent, PageTutorialLauncher, KeepTrialPrompt],
  templateUrl: './dashboard-layout.html',
  styleUrls: ['./dashboard-layout.css'],
})
export class DashboardLayout {
  @ViewChild(CreditTopupComponent) private creditTopup?: CreditTopupComponent;
  @ViewChild('shell', { static: true }) private shellRef?: ElementRef<HTMLElement>;
  /** The phone navigation, while it is shown: its real height (safe area, text size) becomes --mobile-bottom-nav-height on the shell. */
  @ViewChild('mobileNav') set mobileNav(ref: ElementRef<HTMLElement> | undefined) { this.observeNav(ref?.nativeElement ?? null); }
  private navObserver: ResizeObserver | null = null;
  role: string | null = null;
  isUserDropdownOpen = signal(false);
  /** Desktop presentation only; retained while navigating within the dashboard. */
  readonly sidebarState = inject(DashboardSidebarState);
  readonly sidebarCollapsed = this.sidebarState.collapsed;
  isNotificationsDropdownOpen = false;

  unreadCount = 0;

  get unreadCountLabel(): string {
    return this.unreadCount > 99 ? '99+' : String(this.unreadCount);
  }

  meName: string = '';
  mePhotoUrl: string = '';

  get avatarUrl(): string {
    const url = this.mePhotoUrl;
    if (!url) return 'img/default-img.png';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `${environment.backendUrl}${url}`;
  }

  showAppBar    = signal(false);
  showBottomNav  = signal(true);
  isFullScreen   = signal(false);
  /** The tutorials of the page shown (teacher pages only; students use this layout too). Unchanged while moving between two submissions. */
  readonly pageTutorials = signal<PageTutorial[]>([], { equal: sameTutorials });

  device = inject(DeviceService);
  private auth = inject(AuthService);
  readonly accountState = inject(AccountStateService);
  roleService = inject(RoleService);

  readonly mySubscription = computed(() => this.accountState.subscription());
  readonly creditWallet = computed(() => this.accountState.wallet());

  teacherMenu = [
    { name: 'Dashboard', icon: 'bx bxs-widget', path: '/teacher/dashboard' },
    { name: 'My Classes', icon: 'bx bxs-graduation', path: '/teacher/my-classes' },
    { name: 'Reports', icon: 'bx bxs-report', path: '/teacher/reports' },
  ];

  get hasStripeSubscription(): boolean {
    return this.mySubscription()?.billing?.provider !== 'paypal' &&
      ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'].includes(this.mySubscription()?.billing?.status || '');
  }

  get hasPayPalSubscription(): boolean {
    return this.mySubscription()?.billing?.provider === 'paypal' && !!this.mySubscription()?.billing?.canManageSubscription;
  }

  get planButtonLabel(): string {
    if (this.mySubscription()?.billing?.paymentIssue) return 'Manage Billing';
    return this.hasStripeSubscription || this.hasPayPalSubscription ? 'Manage Plan' : 'Upgrade Plan';
  }

  async onPlanButton(): Promise<void> {
    if (this.role !== 'teacher') return;
    await this.router.navigate(['/billing/paypal/manage']);
  }

  async onAddCredits(): Promise<void> { await this.creditTopup?.open(); }

  teacherMenuMobile = [
    { name: 'Dashboard', icon: 'bx bxs-widget', path: '/teacher/dashboard' },
    { name: 'My Classes', short: 'Classes', icon: 'bx bxs-graduation', path: '/teacher/my-classes' },
    { name: 'Rubric Library', short: 'Rubrics', icon: 'bx bx-list-check', path: '/teacher/rubrics' },
    { name: 'Reports', icon: 'bx bxs-report', path: '/teacher/reports' },
    { name: 'Profile', icon: 'bx bxs-user', path: '/teacher/my-profile' },
  ];

  studentMenu = [
    { name: 'Dashboard', icon: 'bx bxs-widget', path: '/student/dashboard' },
    { name: 'My Classes', icon: 'bx bxs-graduation', path: '/student/my-classes' },
    { name: 'Report', icon: 'bx bxs-report', path: '/student/reports' },
  ];

  studentMenuMobile = [
    { name: 'Dashboard', icon: 'bx bxs-widget', path: '/student/dashboard' },
    { name: 'My Classes', icon: 'bx bxs-graduation', path: '/student/my-classes' },
    { name: 'Notification', icon: 'bx bxs-bell', path: '/student/my-notification' },
    { name: 'Profile', icon: 'bx bxs-user', path: '/student/my-profile' },
  ];

  // Array Menu Aktif
  mainMenu: any[] = [];
  mainMenuMobile: any[] = [];

  notifications: BackendNotification[] = [];

  private notificationApi = inject(NotificationApiService);
  private notificationRealtime = inject(NotificationRealtimeService);
  private realtimeEventSub: any;
  private realtimeNotificationSub: Subscription | null = null;

  constructor(private router: Router, private location: Location) {
    // A. Logic Deteksi Detail Page (AppBar vs BottomNav)
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        const url = event.urlAfterRedirects;

        if (url.includes('/detail')) {
          this.showAppBar.set(true);
          this.showBottomNav.set(false);
        } else {
          this.showAppBar.set(false);
          this.showBottomNav.set(true);
        }

        let route = this.router.routerState.snapshot.root;
        while (route.firstChild) route = route.firstChild;
        this.isFullScreen.set(!!route.data['fullScreen']);
        this.pageTutorials.set(tutorialsFor(route));
      }
    });

  }

  async ngOnInit() {
    const token = localStorage.getItem('backend_jwt');
    if (!token) return;
    const payload = token ? decodeJwtPayload(token) : null;
    this.role = (payload && payload.role) || null;

    this.mainMenu = this.role === 'student' ? this.studentMenu : this.teacherMenu;
    this.mainMenuMobile = this.role === 'student' ? this.studentMenuMobile : this.teacherMenuMobile;

    this.listenForNotifications();

    // Each part of the header appears when its own answer is there: the slowest one (the plan) holds nothing else back.
    const requests: Promise<unknown>[] = [this.loadMe(), this.refreshNotificationsPreview(), this.refreshUnreadCount()];
    if (this.role === 'teacher') requests.push(this.accountState.refreshSubscriptionIfStale(), this.accountState.refreshCreditsIfStale(), this.loadInstitution());
    await Promise.allSettled(requests);
  }

  private async loadMe(): Promise<void> {
    const me = await this.auth.getMeProfile();
    this.meName = me.displayName || me.email || '';
    this.mePhotoUrl = me.photoURL || '';
  }

  private async loadInstitution(): Promise<void> {
    if (!await this.accountState.refreshInstitutionIfStale()) return;
    this.mainMenu = [...this.mainMenu, { name: 'Institution', icon: 'bx bxs-buildings', path: '/teacher/institution' }];
    this.mainMenuMobile = [...this.mainMenuMobile, { name: 'Institution', icon: 'bx bxs-buildings', path: '/teacher/institution' }];
  }

  private listenForNotifications(): void {
    this.notificationRealtime.connect();
    this.realtimeNotificationSub = this.notificationRealtime.notifications$.subscribe((n) => {
      if (n?._id && this.notifications.some((item) => item._id === n._id)) return;
      this.notifications = [n, ...(this.notifications || [])].slice(0, 5);
      if (!n?.readAt) {
        this.unreadCount = Math.max(0, Number(this.unreadCount) + 1);
      }
    });
    this.realtimeEventSub = this.notificationRealtime.events$.subscribe((event) => {
      if (this.role === 'teacher' && event?.type === 'credits_updated') {
        if (event?.data?.type === 'referral_reward') void this.accountState.refresh();
        else void this.refreshAuthoritativeCredits();
      }
    });
  }

  ngOnDestroy() {
    this.navObserver?.disconnect();
    this.navObserver = null;
    this.realtimeEventSub?.unsubscribe?.();
    this.realtimeNotificationSub?.unsubscribe();
    this.notificationRealtime.disconnect();
  }

  private async refreshAuthoritativeCredits(): Promise<void> {
    await Promise.all([this.accountState.refreshCredits(), this.accountState.institution() ? this.accountState.refreshInstitution() : null]);
  }

  async retryAccountUsage(): Promise<void> {
    if (this.role !== 'teacher' || this.accountState.subscriptionLoading() || this.accountState.creditsLoading()) return;
    await this.accountState.refresh();
  }

  @HostListener('window:focus')
  async refreshAccountOnFocus(): Promise<void> {
    if (this.role !== 'teacher') return;
    await this.accountState.refreshIfStale(60_000);
  }

  /** Writes the phone navigation's height on the shell and keeps it current; removes it while there is no navigation. */
  private observeNav(nav: HTMLElement | null): void {
    this.navObserver?.disconnect();
    this.navObserver = null;
    const shell = this.shellRef?.nativeElement;
    if (!shell) return;
    if (!nav || typeof ResizeObserver === 'undefined') { shell.style.removeProperty('--mobile-bottom-nav-height'); return; }
    const write = () => shell.style.setProperty('--mobile-bottom-nav-height', `${nav.getBoundingClientRect().height}px`);
    this.navObserver = new ResizeObserver(write);
    this.navObserver.observe(nav);
    write();
  }

  // Helper navigasi
  goBack() {
    this.location.back();
  }

  // Dropdown Logic
  toggleUserDropdown() {
    this.isUserDropdownOpen.update((v) => !v);
    this.isNotificationsDropdownOpen = false;
  }

  toggleNotificationsDropdown() {
    const next = !this.isNotificationsDropdownOpen;
    this.isNotificationsDropdownOpen = next;
    this.isUserDropdownOpen.set(false);

    if (next) {
      this.refreshNotificationsPreview();
      this.refreshUnreadCount();
    }
  }

  private async refreshNotificationsPreview() {
    try {
      this.notifications = await this.notificationApi.listMyNotifications(5);
    } catch {
      this.notifications = [];
    }
  }

  private async refreshUnreadCount() {
    try {
      this.unreadCount = await this.notificationApi.getUnreadCount();
    } catch {
      this.unreadCount = 0;
    }
  }

  iconFor(n: BackendNotification): { icon: string; iconBg: string; iconColor: string } {
    if (n?.type === 'assignment_submitted') {
      return { icon: 'bxs-check-circle', iconBg: 'bg-[#B0F8D5]', iconColor: 'text-[#136C6D]' };
    }
    if (n?.type === 'assignment_uploaded') {
      return { icon: 'bxs-book', iconBg: 'bg-[#D7DBFF]', iconColor: 'text-[#2F2F9F]' };
    }
    if (n?.type === 'assignment_removed') {
      return { icon: 'bxs-trash', iconBg: 'bg-[#FFE3E3]', iconColor: 'text-[#B42318]' };
    }
    if (n?.type === 'credit_usage_nudge') {
      return { icon: 'bxs-wallet', iconBg: 'bg-[#FFF1CC]', iconColor: 'text-[#8A5A00]' };
    }
    return { icon: 'bxs-bell', iconBg: 'bg-[#F3F3F3]', iconColor: 'text-[#474747]' };
  }

  timeFor(n: BackendNotification): string {
    const raw = (n as any)?.createdAt;
    const d = raw ? new Date(raw) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    return d.toLocaleString();
  }

  async onClickNavbarNotification(n: BackendNotification) {
    const route: any = n?.data?.route;
    if (!route || typeof route.path !== 'string') return;

    try {
      if (n?._id && !n.readAt) {
        await this.notificationApi.markRead(n._id);
        this.unreadCount = Math.max(0, Number(this.unreadCount) - 1);
      }
    } catch {
      // ignore
    }

    const commands: any[] = [route.path, ...(Array.isArray(route.params) ? route.params : [])];
    this.closeAllDropdowns();
    this.router.navigate(commands, {
      queryParams: route.queryParams || undefined
    });
  }

  async onMarkNavbarNotificationRead(event: Event, n: BackendNotification) {
    event.stopPropagation();
    if (!n?._id || n.readAt) return;

    const now = new Date().toISOString();
    this.notifications = (this.notifications || []).map((x) => (x._id === n._id ? { ...x, readAt: now } : x));
    this.unreadCount = Math.max(0, Number(this.unreadCount) - 1);

    try {
      await this.notificationApi.markRead(n._id);
    } catch {
      await this.refreshNotificationsPreview();
      await this.refreshUnreadCount();
    }
  }

  async onMarkAllNavbarNotificationsRead(event: Event) {
    event.stopPropagation();
    if (!this.unreadCount) return;

    const now = new Date().toISOString();
    this.notifications = (this.notifications || []).map((x) => ({ ...x, readAt: x.readAt || now }));
    this.unreadCount = 0;

    try {
      await this.notificationApi.markAllRead();
    } catch {
      await this.refreshNotificationsPreview();
      await this.refreshUnreadCount();
    }
  }

  toAllNotifications() {
    const role = this.roleService.currentRole();
    this.closeAllDropdowns();
    this.router.navigate(['/', role, 'my-notification']);
  }

  closeAllDropdowns() {
    this.isUserDropdownOpen.set(false);
    this.isNotificationsDropdownOpen = false;
  }

  // Close dropdown when clicking outside
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target.closest('#user-menu') && !target.closest('#notif-menu')) {
      this.closeAllDropdowns();
    }
  }

  async toLogin() {
    await this.auth.logout();
    localStorage.removeItem('role');
    this.router.navigate(['/login']);
  }
}
