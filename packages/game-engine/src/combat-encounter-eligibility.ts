import { PendingEncounterSchema } from "@strategy-game/shared-types/server";
import type { MovementResolutionResult } from "@strategy-game/shared-types/server";
import { auditHash, compareIds } from "./determinism.js";

type Encounter = MovementResolutionResult["encounters"][number];
type Member = Encounter["members"][number];
export type CombatEncounterIneligibility = "INVALID_ENCOUNTER" | "UNSUPPORTED_COMPONENT" |
  "INVALID_MEMBERSHIP" | "INVALID_IDENTITY" | "INCONSISTENT_CONTACT";
export type CombatEncounterEligibility =
  Readonly<{ status: "candidate"; encounterId: string; members: readonly [Member, Member] }> |
  Readonly<{ status: "ineligible"; reason: CombatEncounterIneligibility }>;

function ineligible(reason: CombatEncounterIneligibility): CombatEncounterEligibility {
  return Object.freeze({ status: "ineligible", reason });
}

/** Server-only structural preflight for one COMPLETE finalized movement-resolution-v1
 * component. Callers must first validate/replay the authoritative full resolution:
 * this function cannot authenticate ownership, hostility, omitted members or geometry.
 * A candidate grants no combat authorization, roles, seed, supported units or outcome.
 * Deliberately not exported through a package barrel or wired into runtime behavior.
 */
export function classifyCombatEncounter(input: unknown): CombatEncounterEligibility {
  try {
    if (input === null || typeof input !== "object") return ineligible("INVALID_ENCOUNTER");
    const raw = input as Record<string, unknown>;
    // Check sizes before schema parsing: rejected components need no traversal, and
    // oversized contact arrays must never cause unbounded per-contact validation.
    if (!Array.isArray(raw.members) || !Array.isArray(raw.contacts)) return ineligible("INVALID_ENCOUNTER");
    if (raw.members.length !== 2) return ineligible("UNSUPPORTED_COMPONENT");
    if (raw.contacts.length > 780) return ineligible("INVALID_ENCOUNTER");
    const parsed = PendingEncounterSchema.safeParse(input);
    if (!parsed.success) return ineligible("INVALID_ENCOUNTER");
    const encounter: Encounter = parsed.data;
    const members = [...encounter.members].sort((a, b) => compareIds(a.formationId, b.formationId));
    const first = members[0]!, second = members[1]!;
    if (first.formationId === second.formationId || first.playerId === second.playerId) {
      return ineligible("INVALID_MEMBERSHIP");
    }
    if (!/^movement-resolution:[a-f0-9]{64}$/.test(encounter.resolutionId) ||
        encounter.encounterId !== `pending-encounter:${auditHash({
          resolutionId: encounter.resolutionId, members: members.map(member => member.formationId)
        })}`) return ineligible("INVALID_IDENTITY");

    // connect() blocks both endpoints. A complete two-member component can have
    // one initial edge OR one swept edge, never repeated/reversed/later edges.
    // Multiple contacts require a larger component; do not select a convenient pair.
    if (encounter.contacts.length !== 1) return ineligible("INCONSISTENT_CONTACT");
    const contact = encounter.contacts[0]!;
    const endpoints = new Set([contact.mover, contact.defender]);
    if (endpoints.size !== 2 || !endpoints.has(first.formationId) || !endpoints.has(second.formationId)) {
      return ineligible("INCONSISTENT_CONTACT");
    }
    if (contact.kind === "initial_contact") {
      if (contact.mover !== first.formationId || contact.orderId !== null || contact.moveNumber !== 0 || contact.parameter !== 0 ||
          contact.mathematicalContact.x !== contact.stopped.xMilli / 1000 ||
          contact.mathematicalContact.y !== contact.stopped.yMilli / 1000) return ineligible("INCONSISTENT_CONTACT");
    } else if (contact.orderId === null || contact.moveNumber === 0 || contact.parameter === 0) {
      return ineligible("INCONSISTENT_CONTACT");
    }
    return Object.freeze({ status: "candidate", encounterId: encounter.encounterId,
      members: Object.freeze([Object.freeze({ ...first }), Object.freeze({ ...second })] as const) });
  } catch {
    // Malformed ordinary fixture inputs and schema/access errors have one fixed
    // non-sensitive result; this preflight is not a hostile-object trust boundary.
    return ineligible("INVALID_ENCOUNTER");
  }
}
