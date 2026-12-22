-- ==============================================================================
-- SERVENTICA — CENTRALIZED PUSH NOTIFICATION SYSTEM (FCM + NOTIFEE)
-- Extends user_devices & notifications, adds notification_preferences,
-- notification_jobs (durable outbox/scheduler), and notification_delivery_attempts.
-- ==============================================================================

-- 1. EXTEND public.user_devices FOR MULTI-APP & MULTI-ROLE SUPPORT
ALTER TABLE public.user_devices
  ADD COLUMN IF NOT EXISTS app_type TEXT NOT NULL DEFAULT 'servetnica-app'
    CHECK (app_type IN ('servetnica-app', 'serv-partner')),
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer', 'partner', 'admin')),
  ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'production'
    CHECK (environment IN ('development', 'staging', 'production')),
  ADD COLUMN IF NOT EXISTS permission_status TEXT NOT NULL DEFAULT 'authorized'
    CHECK (permission_status IN ('authorized', 'denied', 'provisional', 'not_determined')),
  ADD COLUMN IF NOT EXISTS token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Replace old (user_id, device_id) constraint with (user_id, device_id, app_type)
-- so a user testing both Customer & Partner apps on one device doesn't overwrite tokens.
ALTER TABLE public.user_devices DROP CONSTRAINT IF EXISTS uq_user_device_pair;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_user_device_app_pair'
  ) THEN
    ALTER TABLE public.user_devices
      ADD CONSTRAINT uq_user_device_app_pair UNIQUE (user_id, device_id, app_type);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_devices_active_app
  ON public.user_devices(user_id, app_type, is_active);

-- Enable RLS on user_devices
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own devices" ON public.user_devices;
CREATE POLICY "Users can view own devices"
  ON public.user_devices FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own devices" ON public.user_devices;
CREATE POLICY "Users can manage own devices"
  ON public.user_devices FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Update register_or_refresh_device_token RPC with multi-app parameters (backward compatible defaults)
CREATE OR REPLACE FUNCTION public.register_or_refresh_device_token(
  p_user_id UUID,
  p_platform TEXT,
  p_push_token TEXT,
  p_device_id TEXT,
  p_device_model TEXT DEFAULT NULL,
  p_app_version TEXT DEFAULT NULL,
  p_app_type TEXT DEFAULT 'servetnica-app',
  p_role TEXT DEFAULT 'customer',
  p_environment TEXT DEFAULT 'production',
  p_permission_status TEXT DEFAULT 'authorized'
)
RETURNS public.user_devices AS $$
DECLARE
  v_device public.user_devices;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() != p_user_id THEN
    RAISE EXCEPTION 'Unauthorized: Cannot register or refresh device token for another user';
  END IF;

  -- Deactivate this exact FCM token on any other user/app record (handles account switching)
  UPDATE public.user_devices
  SET is_active = FALSE, updated_at = NOW()
  WHERE push_token = p_push_token
    AND (user_id != p_user_id OR app_type != p_app_type);

  INSERT INTO public.user_devices (
    user_id, platform, push_token, device_id, device_model, app_version,
    app_type, role, environment, permission_status,
    is_active, last_seen_at, token_updated_at, created_at, updated_at
  )
  VALUES (
    p_user_id, p_platform, p_push_token, p_device_id, p_device_model, p_app_version,
    p_app_type, p_role, p_environment, p_permission_status,
    TRUE, NOW(), NOW(), NOW(), NOW()
  )
  ON CONFLICT (user_id, device_id, app_type) DO UPDATE SET
    push_token = EXCLUDED.push_token,
    platform = EXCLUDED.platform,
    role = EXCLUDED.role,
    environment = EXCLUDED.environment,
    permission_status = EXCLUDED.permission_status,
    device_model = COALESCE(EXCLUDED.device_model, public.user_devices.device_model),
    app_version = COALESCE(EXCLUDED.app_version, public.user_devices.app_version),
    is_active = TRUE,
    last_seen_at = NOW(),
    token_updated_at = NOW(),
    updated_at = NOW()
  RETURNING * INTO v_device;

  RETURN v_device;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Deactivate device on logout
CREATE OR REPLACE FUNCTION public.deactivate_device_token(
  p_user_id UUID,
  p_device_id TEXT,
  p_app_type TEXT DEFAULT 'servetnica-app'
)
RETURNS BOOLEAN AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() != p_user_id THEN
    RAISE EXCEPTION 'Unauthorized: Cannot deactivate device for another user';
  END IF;

  UPDATE public.user_devices
  SET is_active = FALSE, updated_at = NOW()
  WHERE user_id = p_user_id
    AND device_id = p_device_id
    AND app_type = p_app_type;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2. EXTEND public.notifications (USER-VISIBLE INBOX)
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS app_type TEXT NOT NULL DEFAULT 'servetnica-app'
    CHECK (app_type IN ('servetnica-app', 'serv-partner')),
  ADD COLUMN IF NOT EXISTS event_type TEXT,
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'default'
    CHECK (priority IN ('low', 'default', 'high')),
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notifications_user_app_created
  ON public.notifications(user_id, app_type, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notifications" ON public.notifications;
CREATE POLICY "Users can view own notifications"
  ON public.notifications FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
CREATE POLICY "Users can update own notifications"
  ON public.notifications FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own notifications" ON public.notifications;
CREATE POLICY "Users can delete own notifications"
  ON public.notifications FOR DELETE
  USING (auth.uid() = user_id);

-- 3. NOTIFICATION PREFERENCES TABLE
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  app_type TEXT NOT NULL CHECK (app_type IN ('servetnica-app', 'serv-partner')),
  booking_updates BOOLEAN NOT NULL DEFAULT TRUE,
  service_requests BOOLEAN NOT NULL DEFAULT TRUE,
  service_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  messages BOOLEAN NOT NULL DEFAULT TRUE,
  payments_and_payouts BOOLEAN NOT NULL DEFAULT TRUE,
  promotions BOOLEAN NOT NULL DEFAULT TRUE,
  account_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  quiet_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
  quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_notification_prefs_user_app UNIQUE (user_id, app_type)
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can view own notification preferences"
  ON public.notification_preferences FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can manage own notification preferences"
  ON public.notification_preferences FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);


-- 4. DURABLE NOTIFICATION JOBS & DELIVERY ATTEMPTS (OUTBOX + RETRY + SCHEDULER)
CREATE TABLE IF NOT EXISTS public.notification_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT UNIQUE NOT NULL,
  notification_id UUID REFERENCES public.notifications(id) ON DELETE SET NULL,
  recipient_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  app_type TEXT NOT NULL CHECK (app_type IN ('servetnica-app', 'serv-partner')),
  event_type TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'system',
  priority TEXT NOT NULL DEFAULT 'high' CHECK (priority IN ('low', 'default', 'high')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING',
    'PROCESSING',
    'ACCEPTED_BY_FCM',
    'RETRY_SCHEDULED',
    'PERMANENTLY_FAILED',
    'EXPIRED',
    'CANCELLED'
  )),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_jobs_pending
  ON public.notification_jobs(status, next_retry_at)
  WHERE status IN ('PENDING', 'RETRY_SCHEDULED');

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.notification_jobs(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.user_devices(id) ON DELETE SET NULL,
  fcm_message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('ACCEPTED_BY_FCM', 'RETRYABLE_ERROR', 'INVALID_TOKEN', 'FAILED')),
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_delivery_attempts_job
  ON public.notification_delivery_attempts(job_id, created_at DESC);
