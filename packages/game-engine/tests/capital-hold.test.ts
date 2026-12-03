import { beforeAll, expect, test } from "vitest";
import { CITY_BALANCE_V1, CITY_PROFILE, RepeatingCommandSchema } from "@strategy-game/shared-types";
import type { CapitalHoldState } from "@strategy-game/shared-types";
import { CITY_RUNTIME, InitialWorldArchiveSchema } from "@strategy-game/shared-types/server";
import { applyLoop, freezeLoop, initialLoopTurn, openLoopNext, planCityLoop, resolveLoop } from "../src/combat-loop.js";
import { validateCitySites } from "../src/city-scenario.js";
import { generateWorld } from "../src/world-generation.js";

beforeAll(validateCitySites, 20_000);
const players = ["alpha", "beta"] as const;
const gameId = "capital-hold-fixture";

function scenario(holdTurns?: CapitalHoldState["rules"]["holdTurns"]) {
  const world = generateWorld({ schemaVersion: 1, generatorVersion: "territory-grid-v1", seed: 1,
    players, settings: { regionSide: 5 } });
  if (!world.ok) throw Error("Fixture generation failed");
  const archive = InitialWorldArchiveSchema.parse({ schemaVersion: 1, generatorVersion: "territory-grid-v1", matchId: gameId, payload: world.world });
  let { snapshot } = planCityLoop({ schemaVersion: 1, gameId, turnDurationMs: 300_000 },
    players.map(playerId => ({ schemaVersion: 1, playerId, gameId, active: true })), archive, {
      ...CITY_RUNTIME, balance: { ...CITY_BALANCE_V1, startingCredits: 2_000 },
      ...(holdTurns===undefined?{}:{victoryRules:{kind:"capital-hold-v1",holdTurns}})
    });
  let turn = initialLoopTurn(snapshot, 0);
  let sequence = 0;
  function command(actor: string, body: object) {
    const own = turn.drafts.find(d => d.playerId === actor)!;
    const input = RepeatingCommandSchema.parse({
      schemaVersion: 3, profile: CITY_PROFILE, turnNumber: turn.turn.turnNumber,
      expectedRevision: own.revision, ...body
    });
    const response = applyLoop(turn, snapshot, archive, actor, input, turn.turn.openedAtMs + 1);
    expect(response.error).toBeUndefined();
    turn = response.state;
  }
  function move(actor: string, x: number, y: number) {
    const army = snapshot.formations.find(f => f.ownerPlayerId === actor)!;
    const destination = { x, y };
    if (army.garrisonCityId) {
      command(actor, { kind: "city_edit", edit: { kind: "dispatch", dispatch: {
        dispatchId: `10000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
        cityId: army.garrisonCityId, unitIds: army.unitIds, destination
      } } });
    } else {
      command(actor, { kind: "replace_orders", orders: [
        { type: "move", orderId: `move-${++sequence}`, stackId: army.formationId, destination }
      ] });
    }
  }
  function finish() {
    for (const actor of players) command(actor, { kind: "set_ready", ready: true });
    const frozen = freezeLoop(turn, snapshot, archive);
    const result = resolveLoop(snapshot, frozen, archive);
    if (result.kind !== "city_loop_result") throw Error("Wrong result");
    expect(resolveLoop(snapshot, frozen, archive)).toEqual(result);
    snapshot = result.nextState;
    if (snapshot.objective?.decisiveTurn == null) turn = openLoopNext(turn, turn.turn.openedAtMs + 2);
    return result;
  }
  function capture() {
    move("alpha", 550, 340);
    move("beta", 946, 202);
    finish();
    move("alpha", 750, 240);
    finish();
    move("alpha", 946, 152);
    const result = finish();
    expect(result.captures).toEqual([{ cityId: "andorra-la-vella", fromPlayerId: "beta", toPlayerId: "alpha" }]);
    return result;
  }
  return { capture, command, move, finish };
}

test.each([1, 2, 3] as const)("wins after %i consecutive turns of holding both capitals", holdTurns => {
  const game = scenario(holdTurns);
  const first = game.capture();
  expect(first.nextState.objective).toMatchObject({ controllerPlayerId: "alpha", heldTurns: 1, decisiveTurn: holdTurns === 1 ? 3 : null });
  for (let heldTurns = 2; heldTurns <= holdTurns; heldTurns++) {
    expect(game.finish().nextState.objective).toMatchObject({
      controllerPlayerId: "alpha", heldTurns, decisiveTurn: heldTurns === holdTurns ? heldTurns + 2 : null
    });
  }
});

test("recapturing Andorra ends the other player's streak and keeps planning open", () => {
  const game = scenario(2);
  game.capture();
  game.move("alpha", 966, 122);
  game.move("beta", 946, 152);
  const recaptured = game.finish();
  expect(recaptured.captures).toEqual([{ cityId: "andorra-la-vella", fromPlayerId: "alpha", toPlayerId: "beta" }]);
  expect(recaptured.nextState.objective).toMatchObject({ controllerPlayerId: null, heldTurns: 0, decisiveTurn: null });
  expect(game.finish().turnNumber).toBe(5);
});

test("Bilbao income does not affect victory, and legacy matches retain their open-ended turn loop", () => {
  const objective = scenario(2), legacy = scenario();
  for (const game of [objective, legacy]) {
    game.capture();
    const result = game.finish();
    expect(result.nextState.cityOwners.find(c => c.cityId === "bilbao")?.ownerPlayerId).toBeNull();
    expect(result.economyReports[0]?.entries).toEqual([
      { kind: "income", cityId: "madrid", amount: 400 }, { kind: "income", cityId: "andorra-la-vella", amount: 400 }
    ]);
    expect(result.nextState.objective?.decisiveTurn).toBe(game === objective ? 4 : undefined);
  }
  expect(legacy.finish().turnNumber).toBe(5);
});
