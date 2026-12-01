import { describe, expect, it, vi } from "vitest";
import { InitialWorldArchiveSchema } from "@strategy-game/shared-types/server";
import type { MovementResolutionResult } from "@strategy-game/shared-types/server";
import { createTurn } from "../src/turn.js";
import { observeClosureDeadline } from "../src/turn-closure.js";
import { freezeMovementInput, planMovementResolution, executeValidatedMovement } from "../src/movement-resolution.js";
import { auditHash } from "../src/determinism.js";
import { classifyCombatEncounter } from "../src/combat-encounter-eligibility.js";
import { armyFixture } from "./initial-armies-fixture.js";

type Encounter = MovementResolutionResult["encounters"][number];
function resolved(positions: readonly (readonly [number, number])[], mover?: number) {
  const f = armyFixture(positions.length);
  const archive = InitialWorldArchiveSchema.parse(f.archive);
  const plan = planMovementResolution(f.config, f.players, archive);
  const snapshot = structuredClone(plan.snapshot);
  snapshot.formations.forEach((formation, i) => Object.assign(formation, {
    position: { x: positions[i]![0], y: positions[i]![1] }
  }));
  const closed = observeClosureDeadline(createTurn(f.config, f.players, 1000), 2000);
  const initialFrozen = freezeMovementInput(closed, plan.snapshot, archive);
  const frozen = { ...initialFrozen, players: initialFrozen.players.map((player, i) => ({
    ...player, orders: i === mover ? [{ type: "move" as const, orderId: `move-${i}`,
      stackId: snapshot.formations[i]!.formationId, destination: { x: 100, y: 100 } }] : []
  })) };
  return executeValidatedMovement(snapshot, frozen);
}
function initial(): Encounter { return resolved([[100, 100], [110, 100]]).encounters[0]!; }
function swept(mover = 0): Encounter {
  return resolved(mover === 0 ? [[0, 100], [100, 100]] : [[100, 100], [0, 100]], mover).encounters[0]!;
}
function reject(input: unknown, reason?: string) {
  const result = classifyCombatEncounter(input);
  expect(result.status).toBe("ineligible");
  expect(Object.keys(result).sort()).toEqual(["reason", "status"]);
  if (reason) expect(result).toEqual({ status: "ineligible", reason });
}
function identity(encounter: Encounter, members: Encounter["members"]): Encounter {
  return { ...encounter, members, encounterId: `pending-encounter:${auditHash({
    resolutionId: encounter.resolutionId, members: members.map(member => member.formationId).sort()
  })}` };
}

 describe("finalized two-formation structural preflight", () => {
  it.each(["initial", "swept-first", "swept-second"])("classifies actual %s movement components without assigning combat", kind => {
    const encounter = kind === "initial" ? initial() : swept(kind === "swept-first" ? 0 : 1);
    expect(encounter.contacts[0]!.kind).toBe(kind === "initial" ? "initial_contact" : "swept_contact");
    expect(classifyCombatEncounter(encounter)).toEqual({ status: "candidate", encounterId: encounter.encounterId,
      members: [...encounter.members].sort((a, b) => a.formationId < b.formationId ? -1 : 1) });
    expect(Object.keys(classifyCombatEncounter(encounter)).sort()).toEqual(["encounterId", "members", "status"]);
  });

  it.each([initial, swept])("canonicalizes both member orders without locale, clock or randomness", fixture => {
    const encounter = fixture();
    const original = structuredClone(encounter), expected = classifyCombatEncounter(encounter);
    const locale = vi.spyOn(String.prototype, "localeCompare").mockImplementation(() => { throw Error("locale"); });
    const clock = vi.spyOn(Date, "now").mockImplementation(() => { throw Error("clock"); });
    const random = vi.spyOn(Math, "random").mockImplementation(() => { throw Error("random"); });
    try {
      expect(classifyCombatEncounter({ ...encounter, members: [...encounter.members].reverse() })).toEqual(expected);
      expect(classifyCombatEncounter(encounter)).toEqual(expected);
    } finally { locale.mockRestore(); clock.mockRestore(); random.mockRestore(); }
    expect(encounter).toEqual(original);
  });

  it("accepts deeply frozen input and returns independent immutable member copies", () => {
    const encounter = initial();
    Object.freeze(encounter.members); Object.freeze(encounter.contacts); Object.freeze(encounter);
    const result = classifyCombatEncounter(encounter);
    expect(result.status).toBe("candidate");
    if (result.status !== "candidate") throw Error("Expected candidate");
    expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.members)).toBe(true);
    expect(result.members.every(Object.isFrozen)).toBe(true);
    expect(result.members[0]).not.toBe(encounter.members[0]);
  });

  it("rejects entire actual three-member components instead of selecting a hostile pair", () => {
    const encounter = resolved([[0, 100], [80, 110], [80, 90]], 0).encounters[0]!;
    expect(encounter.members).toHaveLength(3);
    const original = structuredClone(encounter);
    reject(encounter, "UNSUPPORTED_COMPONENT");
    reject({ ...encounter, members: [...encounter.members].reverse(), contacts: [...encounter.contacts].reverse() }, "UNSUPPORTED_COMPONENT");
    expect(encounter).toEqual(original);
  });

  it.each([0, 1, 3, 41, 10000])("rejects member count %i before candidate selection", count => {
    const encounter = initial();
    reject({ ...encounter, members: Array(count).fill(encounter.members[0]) }, "UNSUPPORTED_COMPONENT");
  });

  it.each(["duplicate", "same-owner"])("rejects %s membership", kind => {
    const encounter = initial(), first = encounter.members[0]!, second = encounter.members[1]!;
    const members = [first, kind === "duplicate" ? first : { ...second, playerId: first.playerId }];
    reject(identity(encounter, members), "INVALID_MEMBERSHIP");
  });

  it.each(["", " ", null, 1])("rejects malformed owner %j without echoing identifiers", playerId => {
    const encounter = initial();
    reject({ ...encounter, members: [encounter.members[0], { ...encounter.members[1], playerId }] }, "INVALID_ENCOUNTER");
  });

  it.each(["encounter", "resolution", "resolution-prefix", "status", "policy"])("rejects changed %s identity/policy", kind => {
    const encounter = initial();
    if (kind === "encounter") reject({ ...encounter, encounterId: `pending-encounter:${"0".repeat(64)}` }, "INVALID_IDENTITY");
    if (kind === "resolution") reject({ ...encounter, resolutionId: `movement-resolution:${"0".repeat(64)}` }, "INVALID_IDENTITY");
    if (kind === "resolution-prefix") reject(identity({ ...encounter, resolutionId: "other-runtime" }, encounter.members), "INVALID_IDENTITY");
    if (kind === "status") reject({ ...encounter, status: "resolved" }, "INVALID_ENCOUNTER");
    if (kind === "policy") reject({ ...encounter, policy: "other-policy" }, "INVALID_ENCOUNTER");
  });

  it.each(["self", "outside-mover", "outside-defender"])("rejects %s contact endpoints", kind => {
    const encounter = initial(), contact = encounter.contacts[0]!;
    const outsider = `formation:${"f".repeat(64)}`;
    reject({ ...encounter, contacts: [{ ...contact,
      mover: kind === "outside-mover" ? outsider : contact.mover,
      defender: kind === "self" ? contact.mover : kind === "outside-defender" ? outsider : contact.defender
    }] }, "INCONSISTENT_CONTACT");
  });

  it.each(["missing", "null", "oversized", "duplicate", "reverse", "mixed"])("rejects %s contact graph", kind => {
    const encounter = initial(), contact = encounter.contacts[0]!;
    const contacts = kind === "missing" ? [] : kind === "null" ? null : kind === "oversized" ? Array(781).fill(contact) :
      kind === "duplicate" ? [contact, contact] : kind === "reverse" ? [contact, { ...contact, mover: contact.defender, defender: contact.mover }] :
      [contact, { ...swept().contacts[0]!, mover: contact.mover, defender: contact.defender }];
    reject({ ...encounter, contacts }, ["missing", "null", "oversized"].includes(kind) ? "INVALID_ENCOUNTER" : "INCONSISTENT_CONTACT");
    if (Array.isArray(contacts)) reject({ ...encounter, contacts: [...contacts].reverse() });
  });

  it.each([
    { orderId: "unexpected-order" }, { moveNumber: 1 }, { parameter: 0.1 },
    { mathematicalContact: { x: 900, y: 100 } }, { stopped: { xMilli: 1, yMilli: 1 } }
  ])("rejects inconsistent initial-contact fields %j", changed => {
    const encounter = initial();
    reject({ ...encounter, contacts: [{ ...encounter.contacts[0], ...changed }] }, "INCONSISTENT_CONTACT");
  });

  it("rejects reversed initial endpoints even when both are members", () => {
    const encounter = initial(), contact = encounter.contacts[0]!;
    reject({ ...encounter, contacts: [{ ...contact, mover: contact.defender, defender: contact.mover }] }, "INCONSISTENT_CONTACT");
  });

  it.each([{ orderId: null }, { moveNumber: 0 }, { parameter: 0 }])("rejects inconsistent swept-contact fields %j", changed => {
    const encounter = swept();
    reject({ ...encounter, contacts: [{ ...encounter.contacts[0], ...changed }] }, "INCONSISTENT_CONTACT");
  });

  it.each([
    { orderId: "" }, { orderId: undefined }, { moveNumber: -1 }, { sequence: -1 }, { sequence: 0.5 },
    { parameter: -0.01 }, { parameter: 1.01 }, { parameter: Number.NaN },
    { mathematicalContact: { x: Infinity, y: 100 } }, { mathematicalContact: { x: 1 } },
    { stopped: { xMilli: 4900001, yMilli: 0 } }, { stopped: { xMilli: 0, yMilli: 4200001 } },
    { stopped: { xMilli: 0.5, yMilli: 0 } }, { kind: "unknown" }, { extra: "unexpected" }
  ])("honors the existing richer contact schema for %j", changed => {
    const encounter = swept();
    reject({ ...encounter, contacts: [{ ...encounter.contacts[0], ...changed }] }, "INVALID_ENCOUNTER");
  });

  it.each([null, undefined, false, 0, "encounter", [], {}, { members: [], contacts: [] }])("rejects malformed input %j without throwing", input => {
    expect(() => reject(input)).not.toThrow();
  });

  it("returns fixed failure on a throwing ordinary field instead of exposing its text", () => {
    const input = { get members(): unknown { throw Error("private input details"); }, contacts: [] };
    expect(classifyCombatEncounter(input)).toEqual({ status: "ineligible", reason: "INVALID_ENCOUNTER" });
  });
});
