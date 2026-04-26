// 📡 api.js — Handles all API calls between Expo app and Node.js backend
//
// Configuration is read from env vars (see .env.example):
//   EXPO_PUBLIC_API_URL          → production URL (required)
//   EXPO_PUBLIC_API_URL_LOCAL    → local dev URL (optional, used when __DEV__)
//
// Override the dev-mode default by setting EXPO_PUBLIC_API_URL_LOCAL in .env.

const PRODUCTION_URL = process.env.EXPO_PUBLIC_API_URL;
const LOCAL_URL = process.env.EXPO_PUBLIC_API_URL_LOCAL;

if (!PRODUCTION_URL) {
    throw new Error(
        "EXPO_PUBLIC_API_URL is not set. Add it to your .env (see .env.example)."
    );
}

const SERVER_URL = (typeof __DEV__ !== "undefined" && __DEV__ && LOCAL_URL)
    ? LOCAL_URL
    : PRODUCTION_URL;

const BASE_URL = SERVER_URL.endsWith('/')
    ? SERVER_URL.slice(0, -1)
    : SERVER_URL;


/* -------------------- Helper: Parse JSON Safely -------------------- */
async function handleResponse(res) {
    try {
        const text = await res.text();

        let data;
        try {
            data = JSON.parse(text || "{}");
        } catch (err) {
            console.error("⚠️ JSON parse failed:", err);
            if (text.includes('<html') || text.includes('<!doctype')) {
                return { success: false, status_code: res.status, msg: "Server returned HTML error page" };
            }
            return { success: false, status_code: res.status, msg: "Invalid JSON from server" };
        }

        if (!res.ok) {
            // Map specific status codes to user-friendly messages so callers
            // can branch on `status_code` AND still display `msg` directly.
            let friendlyMsg = data.message || data.msg || `Server error (${res.status})`;
            if (res.status === 429) {
                const retry = data.retry_after_s ? ` Wait ${data.retry_after_s}s.` : "";
                friendlyMsg = `Too soon — please slow down.${retry}`;
            } else if (res.status === 423) {
                friendlyMsg = data.message || "This account is locked to another device.";
            } else if (res.status === 410) {
                friendlyMsg = data.message || "This action has expired. Please refresh and try again.";
            } else if (res.status === 401) {
                friendlyMsg = "Session expired. Please log in again.";
            }

            return {
                success: false,
                status_code: res.status,
                error: data.error || null,
                msg: friendlyMsg,
            };
        }

        return { ...data, success: data.success !== false, status_code: res.status };
    } catch (err) {
        console.error("❌ Response handler crashed:", err);
        return { success: false, msg: "Network or parsing error" };
    }
}

function authHeaders(token) {
    return token
        ? { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
        : { "Content-Type": "application/json" };
}

/* -------------------- 🔐 Login via PIN -------------------- */
export async function loginByPin(pin) {
    try {
        const res = await fetch(`${BASE_URL}/login_pin`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pin }),
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 🕒 Punch In / Out -------------------- */
export async function punchActionMobile(pin, type, locationData = null) {
    try {
        const requestBody = { pin, type };

        if (locationData) {
            requestBody.location = {
                latitude: locationData.latitude,
                longitude: locationData.longitude,
                address: locationData.address
            };
        }

        const res = await fetch(`${BASE_URL}/mobile/punch`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(requestBody),
        });

        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📅 Fetch History -------------------- */
export async function getHistory(empId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/history/${empId}`);
        const data = await handleResponse(res);
        
        return {
            attendance: data.attendance || [],
            leaves: data.leaves || data.leave || []
        };
    } catch (err) {
        console.error("⚠️ History fetch error:", err);
        return { attendance: [], leaves: [] };
    }
}

/* -------------------- 🔑 Admin: Get Today's Attendance -------------------- */
// ✅ NEW — called by AdminScreen after admin login
// Endpoint: GET /mobile/admin/attendance?admin_id=<id>
export async function getAdminAttendance(adminId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/admin/attendance?admin_id=${adminId}`, {
            method: "GET",
            headers: { "Content-Type": "application/json" },
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Admin attendance fetch error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 👤 Get Profile -------------------- */
export async function getEmployeeProfile(empCode) {
    try {
        const res = await fetch(`${BASE_URL}/profile`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ emp_code: empCode }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Profile fetch error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📝 Apply Leave -------------------- */
export async function applyLeave(empId, leaveType, reason, fromDate = null, toDate = null) {
    try {
        const requestBody = { emp_id: empId, type: leaveType, reason };

        if (leaveType === "custom") {
            requestBody.from_date = fromDate;
            requestBody.to_date = toDate;
        }

        const res = await fetch(`${BASE_URL}/api/leave`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(requestBody),
        });

        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Apply leave error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 🔍 Who Am I -------------------- */
export async function getEmployeeByPin(pin) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/whoami/${pin}`);
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ WhoAmI error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📊 Get Employee Attendance (Simplified - uses history) -------------------- */
export async function getEmployeeAttendance(userId) {
    try {
        console.log("📊 Fetching attendance for user:", userId);
        
        const historyData = await getHistory(userId);
        const attendance = Array.isArray(historyData.attendance) ? historyData.attendance : [];
        
        console.log(`✅ Found ${attendance.length} attendance records`);
        
        return {
            success: true,
            attendance: attendance
        };
        
    } catch (err) {
        console.error("⚠️ Attendance fetch error:", err);
        return { 
            success: true, 
            attendance: [],
            msg: "No data available"
        };
    }
}

/* -------------------- 📊 Get Monthly Attendance -------------------- */
export async function getMonthlyAttendance(userId, month, year) {
    try {
        console.log(`📊 Fetching monthly attendance for user ${userId}: ${month}/${year}`);
        
        const data = await getEmployeeAttendance(userId);
        
        if (data.success && data.attendance) {
            const monthlyData = data.attendance.filter(record => {
                if (!record.date) return false;
                const recordDate = new Date(record.date);
                return recordDate.getMonth() === month && 
                       recordDate.getFullYear() === year;
            });
            
            return {
                success: true,
                attendance: monthlyData
            };
        }
        
        return { success: true, attendance: [] };
    } catch (err) {
        console.error("⚠️ Monthly attendance fetch error:", err);
        return { success: true, attendance: [] };
    }
}

/* -------------------- 📊 Get Attendance Statistics -------------------- */
export async function getAttendanceStats(userId) {
    try {
        const data = await getEmployeeAttendance(userId);
        
        if (data.success && data.attendance) {
            const stats = {
                totalDays: data.attendance.length,
                presentDays: data.attendance.filter(d => !d.absent && d.time_in && d.time_out).length,
                leaveDays: data.attendance.filter(d => d.absent === true).length,
            };
            
            return {
                success: true,
                stats
            };
        }
        
        return { success: true, stats: { totalDays: 0, presentDays: 0, leaveDays: 0 } };
    } catch (err) {
        console.error("⚠️ Stats fetch error:", err);
        return { success: true, stats: { totalDays: 0, presentDays: 0, leaveDays: 0 } };
    }
}

/* -------------------- 🖼️ Photo Upload -------------------- */
export const updateProfilePicture = async (userId, imageUri) => {
    try {
        console.log("📤 Updating profile picture for user:", userId);
        
        const formData = new FormData();
        const filename = imageUri.split('/').pop() || 'photo.jpg';
        const match = /\.(\w+)$/.exec(filename);
        const type = match ? `image/${match[1]}` : 'image/jpeg';

        const uri = Platform.OS === 'ios' ? imageUri.replace('file://', '') : imageUri;

        formData.append('photo', {
            uri: uri,
            name: filename,
            type: type,
        });

        const response = await fetch(`${BASE_URL}/mobile/employee/${userId}/photo`, {
            method: 'POST',
            body: formData,
            headers: { 
                'Accept': 'application/json',
                'Content-Type': 'multipart/form-data',
            },
        });

        const result = await handleResponse(response);
        console.log("✅ Upload response:", result);
        
        return result;
    } catch (error) {
        console.error("❌ Upload error:", error);
        return { success: false, msg: "Network error during upload" };
    }
};

export const getUserPhoto = async (userId) => {
    try {
        console.log("📥 Fetching photo for user:", userId);
        
        const res = await fetch(`${BASE_URL}/mobile/employee/${userId}/photo`);
        const data = await handleResponse(res);

        if (data.success && data.photoUrl) {
            if (data.photoUrl.startsWith('/')) {
                data.photoUrl = `${BASE_URL}${data.photoUrl}`;
            }
            console.log("✅ Photo URL:", data.photoUrl);
        }

        return data;
    } catch (err) {
        console.error("⚠️ Get photo error:", err);
        return { success: false, msg: "Network connection failed" };
    }
};

export const deleteProfilePicture = async (userId) => {
    try {
        console.log("🗑️ Deleting photo for user:", userId);
        
        const response = await fetch(`${BASE_URL}/mobile/employee/${userId}/photo`, {
            method: 'DELETE',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
            },
        });

        const result = await handleResponse(response);
        console.log("✅ Delete response:", result);
        
        return result;
    } catch (error) {
        console.error("❌ Delete error:", error);
        return { success: false, msg: "Network error while deleting photo" };
    }
};

/* -------------------- 📄 Download Monthly Report PDF -------------------- */
export async function downloadMonthlyReportPDF(employeeId) {
    try {
        const url = `${BASE_URL}/monthly_report/pdf/${employeeId}`;
        console.log("📥 Downloading PDF from:", url);
        
        const response = await fetch(url);

        if (!response.ok) {
            return { success: false, msg: "Failed to generate PDF" };
        }

        const blob = await response.blob();
        const reader = new FileReader();

        return new Promise((resolve) => {
            reader.onloadend = () => {
                const base64data = reader.result.split(',')[1];
                resolve({
                    success: true,
                    base64: base64data
                });
            };
            reader.readAsDataURL(blob);
        });

    } catch (error) {
        console.error("⚠️ PDF download error:", error);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📱 Device Registration -------------------- */
export async function registerDevice(userId, deviceToken, deviceType) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/device/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ 
                userId, 
                deviceToken, 
                deviceType,
                platform: Platform.OS 
            }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Device registration error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 🔔 Notification Settings -------------------- */
export async function updateNotificationSettings(userId, settings) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/notifications/settings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, settings }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Notification settings error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📍 Location Settings -------------------- */
export async function updateLocationSettings(userId, settings) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/location/settings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, settings }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Location settings error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📊 Dashboard Statistics -------------------- */
export async function getDashboardStats(userId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/dashboard/${userId}/stats`);
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Dashboard stats error:", err);
        return { success: false, stats: {}, msg: "Network connection failed" };
    }
}

/* -------------------- 📋 Leave Requests -------------------- */
export async function getLeaveRequests(userId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/leave/${userId}/requests`);
        const data = await handleResponse(res);
        
        return {
            success: true,
            leaves: data.leaves || data.leave || []
        };
    } catch (err) {
        console.error("⚠️ Leave requests error:", err);
        return { success: true, leaves: [] };
    }
}

export async function cancelLeaveRequest(leaveId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/leave/${leaveId}/cancel`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Cancel leave error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📊 Report Generation -------------------- */
export async function generateReport(userId, reportType, startDate, endDate) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/reports/generate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, reportType, startDate, endDate }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Report generation error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📥 Download Report -------------------- */
export async function downloadReport(reportId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/reports/${reportId}/download`);
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Report download error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 🔄 Sync Offline Data -------------------- */
export async function syncOfflineData(userId, offlineData) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, data: offlineData }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Sync error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- ℹ️ App Version Check -------------------- */
export async function checkAppVersion(currentVersion) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/version`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ currentVersion }),
        });
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Version check error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 🏢 Company Information -------------------- */
export async function getCompanyInfo(companyId) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/company/${companyId}`);
        return await handleResponse(res);
    } catch (err) {
        console.error("⚠️ Company info error:", err);
        return { success: false, msg: "Network connection failed" };
    }
}

/* -------------------- 📅 Holidays -------------------- */
export async function getHolidays(companyId, year) {
    try {
        const res = await fetch(`${BASE_URL}/mobile/holidays/${companyId}/${year}`);
        const data = await handleResponse(res);
        
        return {
            success: true,
            holidays: data.holidays || []
        };
    } catch (err) {
        console.error("⚠️ Holidays fetch error:", err);
        return { success: true, holidays: [] };
    }
}

export { BASE_URL };

/* ============================================================================
 * Anti-fraud endpoints — Phase 2/3.
 * These call the Vercel server defined in [server/](server/). When the server
 * doesn't yet have these routes deployed, callers receive a clear error.
 * ============================================================================ */

/* -------------------- S3: punch nonce -------------------- */
export async function getPunchNonce(token) {
    try {
        const res = await fetch(`${BASE_URL}/punch/init`, {
            method: "POST",
            headers: authHeaders(token),
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network error fetching nonce" };
    }
}

/* -------------------- S3: signed punch commit -------------------- */
export async function commitSignedPunch({ nonce, payload, signature, token }) {
    try {
        const res = await fetch(`${BASE_URL}/punch/commit`, {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({ nonce, payload, signature }),
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network error committing punch" };
    }
}

/* -------------------- S10: bind device -------------------- */
export async function bindDevice({ device_id, push_token, app_version, os_version, token }) {
    try {
        const res = await fetch(`${BASE_URL}/auth/bind-device`, {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({ device_id, push_token, app_version, os_version }),
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network error binding device" };
    }
}

/* -------------------- S10: request re-bind -------------------- */
export async function rebindDevice({ device_id, reason, token }) {
    try {
        const res = await fetch(`${BASE_URL}/auth/rebind-device`, {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({ device_id, reason }),
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network error requesting re-bind" };
    }
}

/* -------------------- S12: liveness verify -------------------- */
export async function verifyLiveness({ video_uri, challenge_id, token }) {
    try {
        const formData = new FormData();
        formData.append("challenge_id", challenge_id);
        const filename = video_uri.split("/").pop();
        formData.append("video", { uri: video_uri, name: filename, type: "video/mp4" });

        const res = await fetch(`${BASE_URL}/liveness/verify`, {
            method: "POST",
            headers: token
                ? { Authorization: `Bearer ${token}` }
                : {},
            body: formData,
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network error verifying liveness" };
    }
}

/* -------------------- S11: device attestation report -------------------- */
export async function reportAttestation({ token_string, platform, token }) {
    try {
        const res = await fetch(`${BASE_URL}/security/attestation`, {
            method: "POST",
            headers: authHeaders(token),
            body: JSON.stringify({ attestation_token: token_string, platform }),
        });
        return await handleResponse(res);
    } catch (err) {
        return { success: false, msg: "Network error reporting attestation" };
    }
}

/* -------------------- S2: Vercel-routed data wrappers --------------------
 * Wrappers for what the mobile app currently calls supabase.from(...) for.
 * Once the Vercel server implements these routes, screens can be migrated
 * one at a time by switching imports from 'lib/supabase' to these wrappers.
 *
 * Until the server endpoints exist, these will return success:false with a
 * clear message — screens still call Supabase directly today, so app keeps
 * working. Migration is tracked in plans/attendify-anti-fraud-hardening.md S2.
 * ----------------------------------------------------------------------- */

export async function listActiveSessions(token) {
    try {
        const res = await fetch(`${BASE_URL}/sessions/active`, {
            headers: authHeaders(token),
        });
        return await handleResponse(res);
    } catch {
        return { success: false, msg: "Network error" };
    }
}

export async function getStudentAttendance({ student_id, from, to, token }) {
    try {
        const url = new URL(`${BASE_URL}/students/${student_id}/attendance`);
        if (from) url.searchParams.set("from", from);
        if (to) url.searchParams.set("to", to);
        const res = await fetch(url.toString(), { headers: authHeaders(token) });
        return await handleResponse(res);
    } catch {
        return { success: false, msg: "Network error" };
    }
}

