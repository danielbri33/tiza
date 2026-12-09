import { TrackingError, type TrackingMember } from "@/modules/tracking/application/common";
import {
  type ProgressReport,
  studentProgressReport,
} from "@/modules/tracking/application/progress";

/** Progreso del alumno, o null si no existe o no lo puede ver. */
export async function findProgress(
  member: TrackingMember,
  studentId: string,
): Promise<ProgressReport | null> {
  try {
    return await studentProgressReport(member, studentId);
  } catch (error) {
    if (error instanceof TrackingError) return null;
    throw error;
  }
}
