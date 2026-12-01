import {isPlatformBrowser} from '@angular/common';
import {Injectable, PLATFORM_ID, inject, signal} from '@angular/core';
import {AppNotification} from '../domain/models';
import {ApiService} from './api';
import {AuthService} from './auth';

@Injectable({providedIn: 'root'})
export class NotificationService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly unreadCount = signal(0);

  async refreshUnread(): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || !this.auth.isAuthenticated()) {
      return;
    }
    try {
      const res = await this.api.get<{items: AppNotification[]}>('/notifications');
      this.unreadCount.set(res.items.filter((n) => !n.is_read).length);
    } catch {
      // Ignore transient refresh failure
    }
  }

  setUnreadCount(count: number): void {
    this.unreadCount.set(Math.max(0, Math.round(count)));
  }
}
