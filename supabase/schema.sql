-- =========================================================================
-- Attendify Database Schema
-- Run this in your Supabase SQL Editor (Dashboard > SQL Editor)
-- =========================================================================

-- 1. PROFILES — extends Supabase auth.users
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('staff', 'student')),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  department TEXT,
  designation TEXT,
  roll_number TEXT,
  device_id TEXT,
  device_registered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Index for student roll number lookup
CREATE INDEX IF NOT EXISTS idx_profiles_roll_number ON profiles(roll_number) WHERE roll_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);

-- 2. SESSIONS — staff creates one per class period
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID REFERENCES profiles(id) NOT NULL,
  class_name TEXT NOT NULL,
  department TEXT,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  geofence_radius_m INTEGER DEFAULT 200,
  otp_code TEXT,
  otp_expires_at TIMESTAMPTZ,
  qr_token TEXT,
  qr_expires_at TIMESTAMPTZ,
  grace_period_min INTEGER DEFAULT 15,
  late_cutoff_min INTEGER DEFAULT 30,
  started_at TIMESTAMPTZ DEFAULT now(),
  closed_at TIMESTAMPTZ,
  is_active BOOLEAN DEFAULT true
);

CREATE INDEX IF NOT EXISTS idx_sessions_staff ON sessions(staff_id);
CREATE INDEX IF NOT EXISTS idx_sessions_active ON sessions(is_active) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_sessions_department ON sessions(department);

-- 3. ATTENDANCE — student punch records
CREATE TABLE IF NOT EXISTS attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES sessions(id) NOT NULL,
  student_id UUID REFERENCES profiles(id) NOT NULL,
  punch_in_at TIMESTAMPTZ DEFAULT now(),
  punch_out_at TIMESTAMPTZ,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  device_id TEXT,
  status TEXT DEFAULT 'present' CHECK (status IN ('present', 'late', 'absent')),
  verification_method TEXT CHECK (verification_method IN ('otp', 'qr', 'ble', 'manual')),
  is_mock_location BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(session_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_session ON attendance(session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance(student_id);

-- 4. OD REQUESTS — On-Duty management
CREATE TABLE IF NOT EXISTS od_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES profiles(id) NOT NULL,
  staff_id UUID REFERENCES profiles(id) NOT NULL,
  session_id UUID REFERENCES sessions(id),
  reason TEXT NOT NULL,
  proof_url TEXT,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_od_student ON od_requests(student_id);
CREATE INDEX IF NOT EXISTS idx_od_staff ON od_requests(staff_id);
CREATE INDEX IF NOT EXISTS idx_od_status ON od_requests(status);

-- =========================================================================
-- ROW LEVEL SECURITY
-- =========================================================================

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE od_requests ENABLE ROW LEVEL SECURITY;

-- PROFILES policies
CREATE POLICY "Users can read own profile"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON profiles FOR UPDATE
  USING (auth.uid() = id);

CREATE POLICY "Staff can read student profiles in their department"
  ON profiles FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM profiles p
      WHERE p.id = auth.uid()
        AND p.role = 'staff'
        AND (profiles.department = p.department OR profiles.department IS NULL)
    )
  );

-- Allow insert during registration (service role or authenticated user creating own profile)
CREATE POLICY "Users can insert own profile"
  ON profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

-- SESSIONS policies
CREATE POLICY "Staff can create sessions"
  ON sessions FOR INSERT
  WITH CHECK (
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'staff')
    AND staff_id = auth.uid()
  );

CREATE POLICY "Staff can update own sessions"
  ON sessions FOR UPDATE
  USING (staff_id = auth.uid());

CREATE POLICY "Staff can read own sessions"
  ON sessions FOR SELECT
  USING (staff_id = auth.uid());

CREATE POLICY "Students can read active sessions"
  ON sessions FOR SELECT
  USING (
    is_active = true
    AND EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'student')
  );

-- ATTENDANCE policies
CREATE POLICY "Students can insert own attendance"
  ON attendance FOR INSERT
  WITH CHECK (student_id = auth.uid());

CREATE POLICY "Students can read own attendance"
  ON attendance FOR SELECT
  USING (student_id = auth.uid());

CREATE POLICY "Staff can read attendance for their sessions"
  ON attendance FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM sessions
      WHERE sessions.id = attendance.session_id
        AND sessions.staff_id = auth.uid()
    )
  );

CREATE POLICY "Staff can update attendance for their sessions"
  ON attendance FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM sessions
      WHERE sessions.id = attendance.session_id
        AND sessions.staff_id = auth.uid()
    )
  );

-- OD REQUESTS policies
CREATE POLICY "Students can create OD requests"
  ON od_requests FOR INSERT
  WITH CHECK (student_id = auth.uid());

CREATE POLICY "Students can read own OD requests"
  ON od_requests FOR SELECT
  USING (student_id = auth.uid());

CREATE POLICY "Students can update own pending OD requests"
  ON od_requests FOR UPDATE
  USING (student_id = auth.uid() AND status = 'pending');

CREATE POLICY "Staff can read OD requests assigned to them"
  ON od_requests FOR SELECT
  USING (staff_id = auth.uid());

CREATE POLICY "Staff can update OD requests assigned to them"
  ON od_requests FOR UPDATE
  USING (staff_id = auth.uid());

-- =========================================================================
-- STORAGE BUCKET for OD proofs
-- =========================================================================
-- Run this separately in Supabase Dashboard > Storage:
-- Create bucket: od-proofs (public: false)
-- Or via SQL:
INSERT INTO storage.buckets (id, name, public)
VALUES ('od-proofs', 'od-proofs', false)
ON CONFLICT (id) DO NOTHING;

-- Storage policies
CREATE POLICY "Students can upload OD proofs"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'od-proofs'
    AND auth.role() = 'authenticated'
  );

CREATE POLICY "Authenticated users can read OD proofs"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'od-proofs'
    AND auth.role() = 'authenticated'
  );
