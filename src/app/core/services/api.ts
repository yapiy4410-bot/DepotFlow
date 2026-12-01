import {HttpClient, HttpErrorResponse, HttpHeaders} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {firstValueFrom} from 'rxjs';
import {ApiErrorPayload} from '../domain/models';
import {AuthService} from './auth';

export class AppApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 0,
  ) {
    super(message);
  }
}

@Injectable({providedIn: 'root'})
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private headers(): HttpHeaders {
    const token = this.auth.session()?.token;
    const base = new HttpHeaders({Accept: 'application/json'});
    return token ? base.set('Authorization', `Bearer ${token}`) : base;
  }

  private mapError(err: unknown): AppApiError {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0) {
        return new AppApiError(
          'NETWORK_OFFLINE',
          'Connexion réseau indisponible. Vérifiez votre accès internet.',
          0,
        );
      }
      if (err.status === 401) {
        this.auth.logout();
      }
      const rawErr = err.error as unknown;
      const innerErr =
        rawErr && typeof rawErr === 'object' && 'error' in rawErr
          ? (rawErr as {error?: unknown}).error
          : null;
      const rawText =
        rawErr && typeof rawErr === 'object' && 'text' in rawErr
          ? String((rawErr as {text?: unknown}).text ?? '')
          : '';
      const rawMessage =
        rawErr && typeof rawErr === 'object' && 'message' in rawErr
          ? String((rawErr as {message?: unknown}).message ?? '')
          : '';

      const isHtmlParseFailure =
        rawErr instanceof SyntaxError ||
        innerErr instanceof SyntaxError ||
        /Unexpected token '<'|is not valid JSON|<!doctype|<html/i.test(rawMessage) ||
        /^\s*</.test(rawText);

      if (isHtmlParseFailure) {
        return new AppApiError(
          'INVALID_SERVER_RESPONSE',
          'Le serveur a renvoyé une réponse HTML inattendue au lieu de JSON. Actualisez la page ou réessayez dans un instant.',
          err.status,
        );
      }

      const body = rawErr as Partial<ApiErrorPayload> | null;
      return new AppApiError(
        body?.code || `HTTP_${err.status}`,
        body?.message || 'Une erreur est survenue lors de la communication avec le serveur.',
        err.status,
      );
    }
    return new AppApiError('UNKNOWN_ERROR', 'Erreur inattendue. Veuillez réessayer.');
  }

  async get<T>(path: string): Promise<T> {
    try {
      return await firstValueFrom(
        this.http.get<T>(`/api${path}`, {headers: this.headers()}),
      );
    } catch (err) {
      throw this.mapError(err);
    }
  }

  async post<T>(path: string, body: unknown = {}): Promise<T> {
    try {
      return await firstValueFrom(
        this.http.post<T>(`/api${path}`, body, {headers: this.headers()}),
      );
    } catch (err) {
      throw this.mapError(err);
    }
  }

  async patch<T>(path: string, body: unknown = {}): Promise<T> {
    try {
      return await firstValueFrom(
        this.http.patch<T>(`/api${path}`, body, {headers: this.headers()}),
      );
    } catch (err) {
      throw this.mapError(err);
    }
  }

  async delete<T>(path: string): Promise<T> {
    try {
      return await firstValueFrom(
        this.http.delete<T>(`/api${path}`, {headers: this.headers()}),
      );
    } catch (err) {
      throw this.mapError(err);
    }
  }
}
