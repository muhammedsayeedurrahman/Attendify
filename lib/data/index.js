// Barrel export for the data layer. Screens should import from here:
//
//   import {
//     loadActiveSessionForStaff, listActiveSessionsForStudents,
//     listAttendanceForSession, recordPunch,
//     listOdRequestsForStudent, uploadOdProof,
//     subscribeToSessionAttendance,
//   } from "../../lib/data";
//
// Architectural rule: nothing in screens/ may import lib/supabase.js
// directly. All data access goes through this layer.

export * from "./sessions";
export * from "./attendance";
export * from "./odRequests";
export * from "./odProofs";
export * from "./profiles";
export * from "./realtime";
