export const APP_NAME = "Auto Card";
export const DEMO_RULES = {
  minimumAge: 21,
  advanceRate: 0.25,
  advanceDeadlineHours: 24,
  refundableBeforeHours: 48,
  inactivityMinutes: 30,
  failedAttempts: 5,
  lockMinutes: 15,
} as const;
export const HOUR_IN_MILLISECONDS = 3_600_000;
export const DAY_IN_MILLISECONDS = 24 * HOUR_IN_MILLISECONDS;

/** Cookie solo para la interfaz: la seguridad real la valida el backend en cada endpoint. */
export const ROLE_COOKIE = "auto-card.role";
export const ROLE_COOKIE_MAX_AGE = DEMO_RULES.inactivityMinutes * 60;
