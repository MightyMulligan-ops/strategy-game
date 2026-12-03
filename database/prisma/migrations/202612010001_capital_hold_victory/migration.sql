-- Admit an optional, creation-time capital objective into the city runtime.
-- Persist its terminal result in the existing immutable snapshot and resolution receipt.
BEGIN;

CREATE OR REPLACE FUNCTION city_loop_profile_ok(c "MatchConfiguration") RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT ((c)."schemaVersion"=1 AND (c)."playerCapacity"=2 AND (c)."rulesetId"='iberian-cities' AND (c)."rulesetVersion"='1' AND (c)."simulationVersion"='iberian-cities-v1'
  AND (NOT ((c)."pinnedRuleset" ? 'victoryRules') OR (c)."pinnedRuleset"->'victoryRules' IN (
    '{"kind":"capital-hold-v1","holdTurns":1}'::jsonb,
    '{"kind":"capital-hold-v1","holdTurns":2}'::jsonb,
    '{"kind":"capital-hold-v1","holdTurns":3}'::jsonb))
  AND (c)."pinnedRuleset"-ARRAY['balance','victoryRules']='{"schemaVersion":3,"ruleset":{"rulesetId":"iberian-cities","version":"1"},"simulationVersion":"iberian-cities-v1","movementTieBreakPolicy":"chronological-speed-v1","europe":{"mapId":"europe-playtest-map-v1","projectionId":"europe-mercator-fixed-v2","maskId":"europe-ne10m-surface-v2","maskSha256":"052b866179d2566fd37b2f22301d48c5e5fcec3f97e6e4bd806dcdc78374bfe6","distanceId":"europe-100-mask-per-game-v1","scenarioId":"iberian-three-cities-v1"}}'::jsonb
  AND jsonb_typeof((c)."pinnedRuleset"#>'{balance,startingCredits}')='number'
  AND ((c)."pinnedRuleset"#>>'{balance,startingCredits}')::numeric BETWEEN 0 AND 1000000000
  AND ((c)."pinnedRuleset"#>>'{balance,startingCredits}')::numeric=trunc(((c)."pinnedRuleset"#>>'{balance,startingCredits}')::numeric)
  AND ((c)."pinnedRuleset"->'balance')-'startingCredits'='{"schemaVersion":1,"infantryPrice":100,"lieutenantPrice":200,"cityIncome":200,"capitalIncome":400,"capacity":5,"recruitmentTurns":1}'::jsonb
  AND (c)."config"=jsonb_build_object('schemaVersion',1,'gameId',(c)."matchId",'turnDurationMs',(c)."turnDurationMs")) IS TRUE;
$$;

-- Compute the only legal objective transition from the immutable starting state and settled city owners.
CREATE FUNCTION city_loop_next_objective(rules jsonb, starting_objective jsonb, settled jsonb, n bigint)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE madrid text; andorra text; controller text; held integer:=0;
BEGIN
 IF rules IS NULL THEN RETURN NULL; END IF;
 IF n>0 THEN
  IF starting_objective->'rules' IS DISTINCT FROM rules OR starting_objective->'decisiveTurn' IS DISTINCT FROM 'null'::jsonb THEN
   RAISE EXCEPTION 'Capital objective requires an unfinished pinned starting state';
  END IF;
  SELECT value->>'ownerPlayerId' INTO STRICT madrid FROM jsonb_array_elements(settled->'cityOwners') WHERE value->>'cityId'='madrid';
  SELECT value->>'ownerPlayerId' INTO STRICT andorra FROM jsonb_array_elements(settled->'cityOwners') WHERE value->>'cityId'='andorra-la-vella';
  IF madrid IS NOT NULL AND madrid=andorra THEN
   controller:=madrid;
   held:=CASE WHEN controller=starting_objective->>'controllerPlayerId' THEN (starting_objective->>'heldTurns')::integer+1 ELSE 1 END;
  END IF;
 END IF;
 RETURN jsonb_build_object('rules',rules,'controllerPlayerId',controller,'heldTurns',held,
   'decisiveTurn',CASE WHEN held=(rules->>'holdTurns')::integer THEN n ELSE NULL END);
END;
$$;

CREATE OR REPLACE FUNCTION city_loop_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE key text; c "MatchConfiguration"; m "Match"; t "Turn"; p "PlayerTurnState"; prior "PlayerSubmissionRevision"; candidate jsonb; n bigint; clock_ms bigint; starting_objective jsonb;
BEGIN
 -- Classify an existing row by its original parent before acquiring city locks.
 -- Historical operations continue to their own guards, including reassignments.
 IF TG_OP='INSERT' THEN key:=NEW."matchId"; ELSE key:=OLD."matchId"; END IF;
 IF TG_TABLE_NAME='MatchConfiguration' THEN
  IF NEW."simulationVersion"='iberian-cities-v1' THEN
   SELECT * INTO STRICT m FROM "Match" WHERE "id"=key FOR UPDATE;
   IF TG_OP<>'INSERT' OR m."status"<>'OPEN' OR NOT city_loop_profile_ok(NEW) THEN
    RAISE EXCEPTION 'Invalid city creation pin';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO c FROM "MatchConfiguration" WHERE "matchId"=key;
 IF TG_TABLE_NAME='GameSnapshotRecord' AND TG_OP<>'DELETE' THEN
  IF (NEW."payload"->>'kind'='city_loop_state' OR NEW."payload"->'schemaVersion'='12'::jsonb) AND NOT city_loop_profile_ok(c) THEN
   RAISE EXCEPTION 'City snapshot requires creation pin';
  END IF;
 END IF;
 IF (c."simulationVersion"='iberian-cities-v1') IS NOT TRUE THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' THEN
   IF NEW."matchId" IS DISTINCT FROM key AND EXISTS(SELECT 1 FROM "MatchConfiguration"
      WHERE "matchId"=NEW."matchId" AND "simulationVersion"='iberian-cities-v1') THEN
    RAISE EXCEPTION 'Historical artifact cannot be moved into city cohort';
   END IF;
  END IF;
  IF TG_TABLE_NAME='PlayerSubmissionRevision' THEN
   IF NEW."cityDraft" IS NOT NULL OR NEW."kind"::text='CITY_EDIT' THEN RAISE EXCEPTION 'City revision requires its own creation pin'; END IF;
  END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO m FROM "Match" WHERE "id"=key FOR UPDATE;
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RAISE EXCEPTION 'City parent required'; END IF;
 IF NOT city_loop_profile_ok(c) THEN RAISE EXCEPTION 'Invalid loop pin'; END IF;
 IF TG_OP='UPDATE' THEN IF OLD."matchId" IS DISTINCT FROM NEW."matchId" THEN RAISE EXCEPTION 'Loop parent immutable'; END IF; END IF;
 IF TG_TABLE_NAME='MatchParticipant' THEN
  IF m."status"<>'OPEN' THEN RAISE EXCEPTION 'Loop roster sealed'; END IF; IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Loop artifacts immutable'; END IF;
 IF TG_TABLE_NAME='MatchWorld' THEN IF TG_OP<>'INSERT' OR m."status"<>'OPEN' THEN RAISE EXCEPTION 'Loop archive immutable'; END IF; IF NEW."seed"<>1 OR NEW."payload"#>'{bounds}'<>'{"width":1000,"height":500}'::jsonb OR NEW."payload"#>'{settings,regionSide}'<>'5'::jsonb OR jsonb_array_length(NEW."payload"->'players')<>2 THEN RAISE EXCEPTION 'Invalid Europe scenario'; END IF; RETURN NEW; END IF;
 IF TG_TABLE_NAME='OrderDependency' THEN RAISE EXCEPTION 'Loop prerequisites unsupported'; END IF;
 IF TG_TABLE_NAME='GameSnapshotRecord' THEN
  IF TG_OP<>'INSERT' OR NEW."stateVersion"<0 OR NEW."stateVersion">4294967294 OR NEW."completedTurnNumber"<>NEW."stateVersion"
   OR (NEW."payload"->'schemaVersion'='12'::jsonb AND NEW."payload"->>'kind'='city_loop_state' AND NEW."payload"->'stateVersion'=to_jsonb(NEW."stateVersion") AND NEW."payload"->'completedTurnNumber'=to_jsonb(NEW."stateVersion") AND NEW."payload"->'snapshotId'=to_jsonb(NEW."snapshotId") AND NEW."snapshotId"~'^loop-state:[a-f0-9]{64}$') IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop snapshot'; END IF;
  IF NEW."stateVersion"=0 THEN IF m."status"<>'OPEN' THEN RAISE EXCEPTION 'No loop backfill'; END IF;
  ELSE
   SELECT * INTO STRICT t FROM "Turn" WHERE "matchId"=key AND "number"=NEW."stateVersion";
   IF t."status"<>'RESOLVING' OR m."currentStateVersion"<>NEW."stateVersion"-1 THEN RAISE EXCEPTION 'Loop snapshot requires current resolution'; END IF;
   IF c."pinnedRuleset" ? 'victoryRules' THEN
    SELECT "payload"->'objective' INTO STRICT starting_objective FROM "GameSnapshotRecord" WHERE "matchId"=key AND "stateVersion"=t."startingStateVersion";
   END IF;
  END IF;
  IF NEW."payload"->'objective' IS DISTINCT FROM city_loop_next_objective(c."pinnedRuleset"->'victoryRules',starting_objective,NEW."payload",NEW."stateVersion") THEN
   RAISE EXCEPTION 'Capital objective must match settled control';
  END IF;
  RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='ResolutionResult' THEN
  SELECT * INTO STRICT t FROM "Turn" WHERE "matchId"=key AND "number"=NEW."turnNumber";
  IF TG_OP<>'INSERT' OR t."status"<>'RESOLVING' OR NEW."nextStateVersion"<>NEW."turnNumber" OR NEW."turnNumber"<>m."currentStateVersion"+1
   OR (NEW."payload"->'schemaVersion'='3'::jsonb AND NEW."payload"->>'kind'='city_loop_commit' AND jsonb_typeof(NEW."payload"->'nextOpenedAtMs')=CASE
     WHEN NEW."payload"#>>'{result,nextState,objective,decisiveTurn}' IS NULL THEN 'number' ELSE 'null' END AND NEW."payload"#>'{result,schemaVersion}'='6'::jsonb AND NEW."payload"#>>'{result,kind}'='city_loop_result'
    AND NEW."payload"#>'{result,turnNumber}'=to_jsonb(NEW."turnNumber") AND NEW."payload"#>'{result,resolutionId}'=to_jsonb(NEW."resolutionId")
    AND NEW."payload"#>'{result,nextState}'=(SELECT "payload" FROM "GameSnapshotRecord" WHERE "matchId"=key AND "stateVersion"=NEW."turnNumber")
    AND NEW."payload"#>'{result,seed}'=(SELECT to_jsonb("seed") FROM "FrozenTurnInputRecord" WHERE "matchId"=key AND "turnNumber"=NEW."turnNumber")) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop commit'; END IF;
  IF (NEW."payload"->>'nextOpenedAtMs')::numeric<t."lastObservedAtMs" OR (NEW."payload"->>'nextOpenedAtMs')::numeric>floor(extract(epoch FROM clock_timestamp())*1000) OR (NEW."payload"->>'nextOpenedAtMs')::numeric<>trunc((NEW."payload"->>'nextOpenedAtMs')::numeric) THEN RAISE EXCEPTION 'Unsafe next opening clock'; END IF;RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='Turn' THEN
  IF TG_OP='INSERT' THEN
   IF NEW."number"<>m."currentStateVersion"+1 AND NOT(NEW."number"=m."currentStateVersion"+2 AND EXISTS(SELECT 1 FROM "Turn" WHERE "matchId"=key AND "number"=NEW."number"-1 AND "status"='RESOLVED')) THEN RAISE EXCEPTION 'Nonsequential loop turn'; END IF;
   IF NEW."status"<>'OPEN' OR NEW."startingStateVersion"<>NEW."number"-1 OR NEW."lastObservedAtMs"<>NEW."openedAtMs" OR NEW."deadlineAtMs"-NEW."openedAtMs"<>c."turnDurationMs" OR NEW."number">4294967295 THEN RAISE EXCEPTION 'Invalid loop opening'; END IF;
   IF NEW."number"=1 THEN IF m."status"<>'OPEN' THEN RAISE EXCEPTION 'Loop first opening only'; END IF;
   ELSE IF NEW."openedAtMs" IS DISTINCT FROM (SELECT ("payload"->>'nextOpenedAtMs')::bigint FROM "ResolutionResult" WHERE "matchId"=key AND "turnNumber"=NEW."number"-1) THEN RAISE EXCEPTION 'Loop window must bind completed resolution'; END IF; END IF;RETURN NEW;
  END IF;
  IF (NEW."number",NEW."startingStateVersion",NEW."openedAtMs",NEW."deadlineAtMs") IS DISTINCT FROM (OLD."number",OLD."startingStateVersion",OLD."openedAtMs",OLD."deadlineAtMs") OR NEW."lastObservedAtMs"<OLD."lastObservedAtMs" THEN RAISE EXCEPTION 'Loop turn identity/clock immutable'; END IF;
  IF OLD."status"='CLOSED' AND NEW."status"='RESOLVING' OR OLD."status"='RESOLVING' AND NEW."status"='RESOLVED' THEN IF to_jsonb(NEW)-'status' IS DISTINCT FROM to_jsonb(OLD)-'status' THEN RAISE EXCEPTION 'Resolution changes status only'; END IF; RETURN NEW; END IF;
  IF OLD."status"<>'OPEN' OR NEW."status" NOT IN ('OPEN','CLOSED') OR NEW."number"<>m."currentStateVersion"+1 THEN RAISE EXCEPTION 'Loop cannot reopen'; END IF;
  IF NEW."status"='OPEN' AND NEW."lastObservedAtMs">=NEW."deadlineAtMs" THEN RAISE EXCEPTION 'Expired loop must close'; END IF;
  IF NEW."status"='CLOSED' AND NOT((NEW."closeReason"='DEADLINE' AND NEW."closedAtMs"=NEW."deadlineAtMs" AND NEW."lastObservedAtMs">=NEW."deadlineAtMs") OR (NEW."closeReason"='ALL_READY' AND NEW."closedAtMs"=NEW."lastObservedAtMs" AND NEW."lastObservedAtMs"<NEW."deadlineAtMs" AND NOT EXISTS(SELECT 1 FROM "PlayerTurnState" WHERE "matchId"=key AND "turnNumber"=NEW."number" AND NOT "ready"))) THEN RAISE EXCEPTION 'Invalid loop closure'; END IF;RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='FrozenTurnInputRecord' THEN
  SELECT * INTO STRICT t FROM "Turn" WHERE "matchId"=key AND "number"=NEW."turnNumber";
  IF TG_OP<>'INSERT' OR t."status"<>'CLOSED' OR NEW."seed"<>mod((SELECT "seed" FROM "MatchWorld" WHERE "matchId"=key)+NEW."turnNumber"-1,4294967296)
   OR (NEW."payload"->>'seedIdentity'~'^loop-seed:[a-f0-9]{64}$') IS NOT TRUE OR NEW."payload" IS DISTINCT FROM city_loop_frozen_payload(key,NEW."turnNumber",NEW."payload"->>'seedIdentity') THEN RAISE EXCEPTION 'Loop frozen input mismatch'; END IF;RETURN NEW;
 END IF;
 n:=NEW."turnNumber";SELECT * INTO STRICT t FROM "Turn" WHERE "matchId"=key AND "number"=n;
 IF TG_OP='UPDATE' THEN IF (NEW."turnNumber",NEW."playerId") IS DISTINCT FROM (OLD."turnNumber",OLD."playerId") THEN RAISE EXCEPTION 'Loop draft identity immutable'; END IF; END IF;
 IF TG_TABLE_NAME='PlayerTurnState' AND TG_OP='INSERT' THEN
  IF t."status"<>'OPEN' OR NEW."revision"<>0 OR NEW."ready" OR NOT NEW."active" THEN RAISE EXCEPTION 'Loop drafts start empty unready'; END IF;RETURN NEW;
 END IF;
 SELECT * INTO STRICT p FROM "PlayerTurnState" WHERE "matchId"=key AND "turnNumber"=n AND "playerId"=NEW."playerId";
 IF TG_TABLE_NAME='PlayerSubmissionRevision' THEN
  IF (jsonb_typeof(NEW."cityDraft")='object'
   AND NEW."cityDraft"->>'playerId'=NEW."playerId"
   AND NEW."cityDraft"-ARRAY['playerId','credits','recruitment','dispatches','commanders','manualCancellations']='{}'::jsonb
   AND jsonb_typeof(NEW."cityDraft"->'credits')='number'
   AND (NEW."cityDraft"->>'credits')::numeric BETWEEN 0 AND 9007199254740991
   AND (NEW."cityDraft"->>'credits')::numeric=trunc((NEW."cityDraft"->>'credits')::numeric)
   AND jsonb_typeof(NEW."cityDraft"->'recruitment')='array' AND jsonb_typeof(NEW."cityDraft"->'dispatches')='array'
   AND jsonb_typeof(NEW."cityDraft"->'commanders')='array' AND jsonb_typeof(NEW."cityDraft"->'manualCancellations')='array') IS NOT TRUE
  THEN RAISE EXCEPTION 'Invalid city draft envelope'; END IF;
 END IF;
 IF TG_TABLE_NAME='PlayerSubmissionRevision' THEN IF NEW."kind"='INITIAL'  THEN IF TG_OP<>'INSERT' OR p."revision"<>0 OR NEW."revision"<>0 OR NEW."ready" OR NEW."command" IS NOT NULL OR NEW."orders"<>'[]'::jsonb THEN RAISE EXCEPTION 'Invalid loop initial history'; END IF;
  IF NEW."cityDraft"->'recruitment'<>'[]'::jsonb OR NEW."cityDraft"->'dispatches'<>'[]'::jsonb OR NEW."cityDraft"->'manualCancellations'<>'[]'::jsonb OR
     NEW."cityDraft"->'credits' IS DISTINCT FROM (SELECT a->'credits' FROM "GameSnapshotRecord" r,jsonb_array_elements(r."payload"#>'{economy,treasury}') a
       WHERE r."matchId"=key AND r."stateVersion"=n-1 AND a->>'playerId'=NEW."playerId") THEN RAISE EXCEPTION 'Invalid initial city draft'; END IF;
  RETURN NEW; END IF; END IF;
 IF t."status"<>'OPEN' OR n<>m."currentStateVersion"+1 THEN RAISE EXCEPTION 'Loop current OPEN turn required'; END IF;
 clock_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF clock_ms<t."openedAtMs" THEN RAISE EXCEPTION 'Loop clock rollback'; END IF;
 IF clock_ms>=t."deadlineAtMs" THEN RAISE EXCEPTION 'Loop acceptance expired' USING ERRCODE='P0059'; END IF;
 SELECT * INTO STRICT prior FROM "PlayerSubmissionRevision" WHERE "matchId"=key AND "turnNumber"=n AND "playerId"=p."playerId" AND "revision"=p."revision";
 IF TG_TABLE_NAME='PlayerSubmissionRevision' THEN
  IF TG_OP<>'INSERT' OR NEW."revision"<>p."revision"+1 OR (NEW."command"->'schemaVersion'='3'::jsonb AND NEW."command"->'profile'=((c."pinnedRuleset"->'europe')-'maskSha256'||jsonb_build_object('profileId','iberian-cities-v1')) AND NEW."command"->'turnNumber'=to_jsonb(n) AND NEW."command"->'expectedRevision'=to_jsonb(p."revision") AND city_loop_queue_ok(key,n,p."playerId",NEW."orders")) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop revision'; END IF;
  IF NEW."kind"::text<>'CITY_EDIT' AND NEW."cityDraft" IS DISTINCT FROM prior."cityDraft" THEN RAISE EXCEPTION 'Non-city command cannot change economy'; END IF;
  IF NEW."kind"='SET_READY' THEN
   IF (NEW."command"-ARRAY['profile','schemaVersion','turnNumber','expectedRevision','kind','ready']='{}'::jsonb AND NEW."command"->>'kind'='set_ready' AND NEW."command"->'ready'=to_jsonb(NEW."ready") AND NEW."ready"<>p."ready" AND NEW."orders"=prior."orders") IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop Ready'; END IF;
  ELSE
   IF p."ready" OR NEW."ready" THEN RAISE EXCEPTION 'Loop Ready locks orders'; END IF;
   IF NEW."kind"::text='CITY_EDIT' THEN
    IF (NEW."command"-ARRAY['profile','schemaVersion','turnNumber','expectedRevision','kind','edit']='{}'::jsonb
        AND NEW."command"->>'kind'='city_edit'
        AND NEW."command"#>>'{edit,kind}' IN ('recruit','cancel_recruitment','choose_commander','dispatch','cancel_dispatch')
        AND NEW."orders"=prior."orders"
        AND city_loop_credit_edit_ok(
         (SELECT "payload" FROM "GameSnapshotRecord" WHERE "matchId"=key AND "stateVersion"=n-1),
         prior."cityDraft",NEW."cityDraft",NEW."command"->'edit',n)) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid city edit'; END IF;
   ELSIF NEW."kind"='REPLACE_ORDERS' THEN IF (NEW."command"-ARRAY['profile','schemaVersion','turnNumber','expectedRevision','kind','orders']='{}'::jsonb AND NEW."command"->>'kind'='replace_orders' AND NEW."command"->'orders'=NEW."orders") IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop replacement'; END IF;
   ELSIF NEW."kind"='CANCEL_ORDER' THEN
    IF (NEW."command"-ARRAY['profile','schemaVersion','turnNumber','expectedRevision','kind','orderId']='{}'::jsonb AND NEW."command"->>'kind'='cancel_order' AND EXISTS(SELECT 1 FROM jsonb_array_elements(prior."orders") entry WHERE entry->'orderId'=NEW."command"->'orderId')) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop cancellation'; END IF;
    SELECT coalesce(jsonb_agg(value ORDER BY ord),'[]'::jsonb) INTO candidate FROM jsonb_array_elements(prior."orders") WITH ORDINALITY q(value,ord) WHERE value->'orderId'<>NEW."command"->'orderId';IF candidate IS DISTINCT FROM NEW."orders" THEN RAISE EXCEPTION 'Loop cancellation must preserve rest'; END IF;
   ELSE RAISE EXCEPTION 'Invalid loop command'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='PlayerTurnState' THEN
  IF TG_OP<>'UPDATE' OR NEW."active" IS DISTINCT FROM OLD."active" OR NEW."revision"<>OLD."revision"+1 OR NOT EXISTS(SELECT 1 FROM "PlayerSubmissionRevision" WHERE "matchId"=key AND "turnNumber"=n AND "playerId"=NEW."playerId" AND "revision"=NEW."revision" AND "ready"=NEW."ready") THEN RAISE EXCEPTION 'Loop CAS requires history'; END IF;
 ELSIF TG_TABLE_NAME='PlayerOrder' THEN
  IF p."ready" OR prior."kind" NOT IN ('REPLACE_ORDERS','CANCEL_ORDER') OR (NEW."kind"='MOVE' AND NEW."lastRevision"=p."revision" AND NEW."orderId"=NEW."payload"->>'orderId' AND city_loop_queue_ok(key,n,p."playerId",jsonb_build_array(NEW."payload"))) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop order'; END IF;
 ELSE RAISE EXCEPTION 'Unknown loop artifact'; END IF;RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION city_loop_bundle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE key text; m "Match"; c "MatchConfiguration"; t "Turn"; s jsonb; previous jsonb; next_state jsonb; result jsonb; receipt jsonb; p "PlayerTurnState"; latest "PlayerSubmissionRevision"; n bigint; u jsonb; f jsonb; original jsonb; city jsonb; active_orders jsonb; clock_ms bigint; actor text; finished boolean:=false; expects_open integer;
BEGIN
 IF TG_TABLE_NAME='Match' THEN key:=NEW."id"; ELSE key:=NEW."matchId"; END IF;
 SELECT * INTO m FROM "Match" WHERE "id"=key;IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM "MatchConfiguration" WHERE "matchId"=key;
 IF (c."simulationVersion"='iberian-cities-v1') IS NOT TRUE THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM "MatchWorld" WHERE "matchId"=key) THEN RAISE EXCEPTION 'City world archive required'; END IF;
 IF m."status"<>'RUNNING' OR NOT city_loop_profile_ok(c) OR m."currentStateVersion" NOT BETWEEN 0 AND 4294967294 THEN RAISE EXCEPTION 'Loop bundle requires supported running match'; END IF;
 IF c."pinnedRuleset" ? 'victoryRules' THEN
  SELECT "payload"#>>'{objective,decisiveTurn}' IS NOT NULL INTO STRICT finished
   FROM "GameSnapshotRecord" WHERE "matchId"=key AND "stateVersion"=m."currentStateVersion";
 END IF;
 expects_open:=CASE WHEN finished THEN 0 ELSE 1 END;
 IF (SELECT count(*) FROM "Turn" WHERE "matchId"=key)<>m."currentStateVersion"+expects_open
  OR (SELECT count(*) FROM "GameSnapshotRecord" WHERE "matchId"=key)<>m."currentStateVersion"+1
  OR (SELECT count(*) FROM "ResolutionResult" WHERE "matchId"=key)<>m."currentStateVersion"
  OR (SELECT count(*) FROM "Turn" WHERE "matchId"=key AND "status" IN ('OPEN','CLOSED'))<>expects_open
  OR EXISTS(SELECT 1 FROM "Turn" WHERE "matchId"=key AND ("number"<1 OR "number">m."currentStateVersion"+expects_open OR "startingStateVersion"<>"number"-1 OR ("number"<=m."currentStateVersion" AND "status"<>'RESOLVED') OR ("number"=m."currentStateVersion"+1 AND "status" NOT IN ('OPEN','CLOSED')))) THEN RAISE EXCEPTION 'Loop atomic sequential turn bundle incomplete'; END IF;
 IF TG_TABLE_NAME='Match' THEN n:=1;
 ELSIF TG_TABLE_NAME='GameSnapshotRecord' THEN n:=greatest(1,NEW."stateVersion");
 ELSIF TG_TABLE_NAME='Turn' THEN n:=NEW."number";
 ELSE n:=NEW."turnNumber"; END IF;
 -- Turn has number rather than turnNumber; the table-specific branch must be first.
 SELECT * INTO STRICT t FROM "Turn" WHERE "matchId"=key AND "number"=n;
 SELECT "payload" INTO STRICT s FROM "GameSnapshotRecord" WHERE "matchId"=key AND "stateVersion"=n-1;
 IF (s->'schemaVersion'='12'::jsonb AND s->>'kind'='city_loop_state' AND s->'stateVersion'=to_jsonb(n-1) AND s->'completedTurnNumber'=to_jsonb(n-1)
  AND s->'config'=c."config" AND s->'ruleset'=c."pinnedRuleset"->'ruleset' AND s->>'simulationVersion'=c."simulationVersion"
  AND s#>'{economy,balance}'=c."pinnedRuleset"->'balance' AND jsonb_typeof(s#>'{economy,treasury}')='array'
  AND jsonb_typeof(s->'units')='array' AND jsonb_typeof(s->'formations')='array' AND jsonb_typeof(s->'cityOwners')='array' AND combat_policy_ok(s->'combatPolicy',s->'players')) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid loop starting state'; END IF;
 IF n=1 THEN
  IF (SELECT count(*) FROM "MatchParticipant" WHERE "matchId"=key AND "active")<>jsonb_array_length(s->'players') OR jsonb_array_length(s->'units')<>6*jsonb_array_length(s->'players') OR jsonb_array_length(s->'formations')<>jsonb_array_length(s->'players') OR s->'predecessorResolutionId'<>'null'::jsonb THEN RAISE EXCEPTION 'Invalid loop genesis roster'; END IF;
 ELSE
  SELECT "payload" INTO STRICT receipt FROM "ResolutionResult" WHERE "matchId"=key AND "turnNumber"=n-1;
  IF s IS DISTINCT FROM receipt#>'{result,nextState}' OR t."openedAtMs"<>(receipt->>'nextOpenedAtMs')::bigint THEN RAISE EXCEPTION 'Loop predecessor/starting state mismatch'; END IF;
 END IF;
 IF t."deadlineAtMs"-t."openedAtMs"<>c."turnDurationMs" OR t."lastObservedAtMs"<t."openedAtMs" THEN RAISE EXCEPTION 'Loop window changed'; END IF;
 IF TG_TABLE_NAME IN ('PlayerTurnState','PlayerSubmissionRevision','PlayerOrder') THEN actor:=NEW."playerId"; ELSE actor:=NULL; END IF;
 FOR p IN SELECT * FROM "PlayerTurnState" WHERE "matchId"=key AND "turnNumber"=n AND (actor IS NULL OR "playerId"=actor) LOOP
  IF NOT p."active" OR NOT EXISTS(SELECT 1 FROM "MatchParticipant" WHERE "matchId"=key AND "playerId"=p."playerId" AND "active") OR (SELECT count(*) FROM "PlayerSubmissionRevision" WHERE "matchId"=key AND "turnNumber"=n AND "playerId"=p."playerId")<>p."revision"+1 THEN RAISE EXCEPTION 'Loop revision gap/roster mismatch'; END IF;
  SELECT * INTO STRICT latest FROM "PlayerSubmissionRevision" WHERE "matchId"=key AND "turnNumber"=n AND "playerId"=p."playerId" AND "revision"=p."revision";
  SELECT coalesce(jsonb_agg("payload" ORDER BY "draftPosition"),'[]'::jsonb) INTO active_orders FROM "PlayerOrder" WHERE "matchId"=key AND "turnNumber"=n AND "playerId"=p."playerId" AND "active";
  IF p."ready"<>latest."ready" OR active_orders IS DISTINCT FROM latest."orders" OR NOT city_loop_queue_ok(key,n,p."playerId",latest."orders") THEN RAISE EXCEPTION 'Loop latest draft mismatch'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM "PlayerTurnState" WHERE "matchId"=key AND "turnNumber"=n)<>jsonb_array_length(s->'players') THEN RAISE EXCEPTION 'Loop next turn missing participants'; END IF;
 IF t."status"='OPEN' THEN
  IF EXISTS(SELECT 1 FROM "FrozenTurnInputRecord" WHERE "matchId"=key AND "turnNumber"=n) OR NOT EXISTS(SELECT 1 FROM "PlayerTurnState" WHERE "matchId"=key AND "turnNumber"=n AND NOT "ready") THEN RAISE EXCEPTION 'Invalid loop OPEN state'; END IF;
 ELSE IF NOT EXISTS(SELECT 1 FROM "FrozenTurnInputRecord" WHERE "matchId"=key AND "turnNumber"=n AND "payload"=city_loop_frozen_payload(key,n,"payload"->>'seedIdentity')) THEN RAISE EXCEPTION 'Loop closed requires exact frozen input'; END IF;END IF;
 IF t."status"='RESOLVED' THEN
  SELECT "payload" INTO STRICT receipt FROM "ResolutionResult" WHERE "matchId"=key AND "turnNumber"=n;result:=receipt->'result';next_state:=result->'nextState';
  IF result->'startingSnapshotId' IS DISTINCT FROM s->'snapshotId' OR result->'runtimeProfile' IS DISTINCT FROM c."pinnedRuleset" OR next_state->'predecessorResolutionId' IS DISTINCT FROM result->'resolutionId'
   OR NOT EXISTS(SELECT 1 FROM "GameSnapshotRecord" WHERE "matchId"=key AND "stateVersion"=n AND "payload"=next_state)
  THEN RAISE EXCEPTION 'Loop complete result missing'; END IF;
  IF next_state#>>'{objective,decisiveTurn}' IS NOT NULL THEN
   IF NOT finished OR n<>m."currentStateVersion" OR receipt->'nextOpenedAtMs' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Decisive loop result must be final';
   END IF;
  ELSIF NOT EXISTS(SELECT 1 FROM "Turn" WHERE "matchId"=key AND "number"=n+1 AND "startingStateVersion"=n AND "openedAtMs"=(receipt->>'nextOpenedAtMs')::bigint AND "deadlineAtMs"="openedAtMs"+c."turnDurationMs") THEN
   RAISE EXCEPTION 'Loop successor missing';
  END IF;
  IF next_state-ARRAY['snapshotId','stateVersion','completedTurnNumber','predecessorResolutionId','units', 'formations','cityOwners','economy','objective'] IS DISTINCT FROM s-ARRAY['snapshotId','stateVersion','completedTurnNumber','predecessorResolutionId','units','formations','cityOwners','economy','objective'] THEN RAISE EXCEPTION 'Loop policy/config/provenance state changed'; END IF;
  IF jsonb_typeof(next_state->'units') IS DISTINCT FROM 'array' OR jsonb_typeof(next_state->'formations') IS DISTINCT FROM 'array' OR jsonb_typeof(next_state->'cityOwners') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Missing loop survivor arrays'; END IF;
  IF next_state#>'{economy,balance}' IS DISTINCT FROM s#>'{economy,balance}'
   OR jsonb_typeof(result->'captures') IS DISTINCT FROM 'array'
   OR jsonb_typeof(result->'economyReports') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'Missing city result or changed balance'; END IF;
  FOR u IN SELECT value FROM jsonb_array_elements(next_state->'units') LOOP
   SELECT value INTO original FROM jsonb_array_elements(s->'units') WHERE value->'unitId'=u->'unitId';
   IF FOUND AND u-'hp' IS DISTINCT FROM original-'hp' THEN RAISE EXCEPTION 'Surviving city unit provenance cannot change'; END IF;
   IF (u->>'originalSpawnNodeId') NOT IN ('madrid','andorra-la-vella','bilbao')
    OR jsonb_typeof(u->'hp') IS DISTINCT FROM 'number' OR (u->>'hp')::numeric NOT BETWEEN 1 AND (u->>'maxHp')::numeric
   THEN RAISE EXCEPTION 'Invalid city unit'; END IF;
  END LOOP;
  FOR f IN SELECT value FROM jsonb_array_elements(next_state->'formations') LOOP
   IF jsonb_typeof(f->'unitIds') IS DISTINCT FROM 'array' OR jsonb_array_length(f->'unitIds')=0
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(f->'unitIds') member WHERE NOT EXISTS
      (SELECT 1 FROM jsonb_array_elements(next_state->'units') unit WHERE unit->'unitId'=member AND unit->'ownerPlayerId'=f->'ownerPlayerId'))
    OR (f#>>'{position,xMilli}')::numeric NOT BETWEEN 0 AND 1000000 OR (f#>>'{position,yMilli}')::numeric NOT BETWEEN 0 AND 500000
   THEN RAISE EXCEPTION 'Invalid city formation'; END IF;
  END LOOP;
  IF (SELECT count(DISTINCT value->'unitId') FROM jsonb_array_elements(next_state->'units'))<>jsonb_array_length(next_state->'units') OR (SELECT count(*) FROM jsonb_array_elements(next_state->'formations') form,jsonb_array_elements(form->'unitIds'))<>jsonb_array_length(next_state->'units') OR (SELECT count(DISTINCT member) FROM jsonb_array_elements(next_state->'formations') form,jsonb_array_elements(form->'unitIds') member)<>jsonb_array_length(next_state->'units') THEN RAISE EXCEPTION 'Loop surviving membership must be unique complete'; END IF;
  IF jsonb_array_length(next_state->'cityOwners')<>jsonb_array_length(s->'cityOwners') OR (SELECT count(DISTINCT value->'cityId') FROM jsonb_array_elements(next_state->'cityOwners'))<>jsonb_array_length(s->'cityOwners') THEN RAISE EXCEPTION 'Loop city set changed'; END IF;
  FOR city IN SELECT value FROM jsonb_array_elements(next_state->'cityOwners') LOOP
   SELECT value INTO STRICT original FROM jsonb_array_elements(s->'cityOwners') WHERE value->'cityId'=city->'cityId';
   IF city->'ownerPlayerId'<>'null'::jsonb AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'players') player WHERE player->'playerId'=city->'ownerPlayerId') OR city-ARRAY['cityId','ownerPlayerId']<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid loop city owner'; END IF;
   IF city->'ownerPlayerId' IS DISTINCT FROM original->'ownerPlayerId' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(result->'captures') change WHERE change->'cityId'=city->'cityId' AND change->'toPlayerId'=city->'ownerPlayerId') THEN RAISE EXCEPTION 'Loop capture requires complete victorious recipient'; END IF;
  END LOOP;
 END IF;
 -- Commit-time late acceptance never gets a hidden extension. Fresh initial drafts
 -- and deadline closure are allowed; a newly opened successor must still be fresh.
 clock_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF t."status"='OPEN' AND n>1 AND t."openedAtMs">clock_ms THEN RAISE EXCEPTION 'Loop future opening'; END IF;
 IF t."status"='OPEN' AND (n>1 OR EXISTS(SELECT 1 FROM "PlayerTurnState" WHERE "matchId"=key AND "turnNumber"=n AND "revision">0)) AND clock_ms>=t."deadlineAtMs" THEN RAISE EXCEPTION 'Loop commit window expired' USING ERRCODE='P0059'; END IF;
 IF t."status"='CLOSED' AND t."closeReason"='ALL_READY' AND clock_ms>=t."deadlineAtMs" THEN RAISE EXCEPTION 'Loop Ready commit expired' USING ERRCODE='P0059'; END IF;
 RETURN NULL;
END;
$$;

COMMIT;
