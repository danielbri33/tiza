import {
  type AssignmentDetail,
  assignmentDetail,
} from "@/modules/tracking/application/assignments";
import { TrackingError, type TrackingMember } from "@/modules/tracking/application/common";

/** Detalle de la tarea, o null si no existe o no la puede ver. */
export async function findAssignmentDetail(
  member: TrackingMember,
  id: string,
): Promise<AssignmentDetail | null> {
  try {
    return await assignmentDetail(member, id);
  } catch (error) {
    if (error instanceof TrackingError) return null;
    throw error;
  }
}
