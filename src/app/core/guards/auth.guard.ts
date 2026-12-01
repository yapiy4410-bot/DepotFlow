import {inject} from '@angular/core';
import {CanActivateFn, Router} from '@angular/router';
import {Permission} from '../domain/permissions';
import {AuthService} from '../services/auth';

export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.isAuthenticated()) {
    return true;
  }
  return router.createUrlTree(['/login']);
};

export function permissionGuard(permission: Permission): CanActivateFn {
  return () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.isAuthenticated()) {
      return router.createUrlTree(['/login']);
    }
    if (auth.can(permission)) {
      return true;
    }
    if (auth.role() === 'driver') {
      return router.createUrlTree(['/deliveries']);
    }
    return router.createUrlTree(['/dashboard']);
  };
}
