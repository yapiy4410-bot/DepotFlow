import {isPlatformBrowser} from '@angular/common';
import {HttpClient, HttpHeaders} from '@angular/common/http';
import {Injectable, PLATFORM_ID, computed, inject, signal} from '@angular/core';
import {firstValueFrom} from 'rxjs';
import {AuthSession, Depot, Role} from '../domain/models';
import {Permission, hasPermission} from '../domain/permissions';

const SESSION_KEY = 'depotflow_session_v1';

export interface UserDepotMembership {
  depot: Depot;
  role: Role;
  is_current: boolean;
}

@Injectable({providedIn: 'root'})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);

  readonly session = signal<AuthSession | null>(null);
  readonly initialized = signal(false);
  readonly userDepots = signal<UserDepotMembership[]>([]);

  readonly user = computed(() => this.session()?.user ?? null);
  readonly depot = computed(() => this.session()?.depot ?? null);
  readonly role = computed<Role | null>(() => this.session()?.user.role ?? null);
  readonly isAuthenticated = computed(() => Boolean(this.session()?.token));

  constructor() {
    this.restoreFromStorage();
  }

  private restoreFromStorage(): void {
    if (!isPlatformBrowser(this.platformId)) {
      this.initialized.set(true);
      return;
    }
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AuthSession;
        if (parsed?.token && parsed?.expires_at && new Date(parsed.expires_at).getTime() > Date.now()) {
          this.session.set(parsed);
          void this.loadUserDepots();
        } else {
          localStorage.removeItem(SESSION_KEY);
        }
      }
    } catch {
      localStorage.removeItem(SESSION_KEY);
    }
    this.initialized.set(true);
  }

  private persistSession(s: AuthSession | null): void {
    this.session.set(s);
    if (!isPlatformBrowser(this.platformId)) return;
    if (s) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    } else {
      localStorage.removeItem(SESSION_KEY);
      this.userDepots.set([]);
    }
  }

  can(permission: Permission): boolean {
    return hasPermission(this.role(), permission);
  }

  private authHeaders(): HttpHeaders {
    const token = this.session()?.token ?? '';
    return token ? new HttpHeaders({Authorization: `Bearer ${token}`}) : new HttpHeaders();
  }

  async loadUserDepots(): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || !this.session()?.token) return;
    try {
      const res = await firstValueFrom(
        this.http.get<{items: UserDepotMembership[]}>('/api/auth/depots', {
          headers: this.authHeaders(),
        }),
      );
      this.userDepots.set(res.items);
    } catch {
      // Non-fatal: keep existing depot in session
    }
  }

  async switchDepot(depotId: string): Promise<AuthSession> {
    const res = await firstValueFrom(
      this.http.post<AuthSession>(
        '/api/auth/switch-depot',
        {depot_id: depotId},
        {headers: this.authHeaders()},
      ),
    );
    this.persistSession(res);
    await this.loadUserDepots();
    return res;
  }

  async loginWithEmail(email: string): Promise<AuthSession> {
    const res = await firstValueFrom(
      this.http.post<AuthSession>('/api/auth/login', {email}),
    );
    this.persistSession(res);
    await this.loadUserDepots();
    return res;
  }

  async loginAsDemoRole(role: Role): Promise<AuthSession> {
    const res = await firstValueFrom(
      this.http.post<AuthSession>('/api/auth/login', {role}),
    );
    this.persistSession(res);
    await this.loadUserDepots();
    return res;
  }

  async completeOnboarding(payload: {
    depot_name: string;
    city: string;
    address: string;
    phone: string;
    owner_email: string;
    owner_name: string;
    products: unknown[];
  }): Promise<AuthSession> {
    const res = await firstValueFrom(
      this.http.post<AuthSession>('/api/onboarding', payload),
    );
    this.persistSession(res);
    await this.loadUserDepots();
    return res;
  }

  updateDepotLocal(depot: Depot): void {
    const cur = this.session();
    if (!cur) return;
    this.persistSession({...cur, depot});
    this.userDepots.update((items) =>
      items.map((item) => (item.depot.id === depot.id ? {...item, depot} : item)),
    );
  }

  setSession(s: AuthSession): void {
    this.persistSession(s);
    void this.loadUserDepots();
  }

  logout(): void {
    this.persistSession(null);
  }
}
