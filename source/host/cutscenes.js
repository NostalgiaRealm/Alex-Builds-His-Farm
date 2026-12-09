import {storySequences, multilingualOverrides, speechActors} from './story-sequences.js';

// Scene and actor layouts below are from the retail Direct3D image and all
// four Montréal SNA sets. docs/cinematic-completion.md records the owners.
const MOTOR = 0x71c340;
const BLOCKS = 0x7f8560;
const FRAME = 0x846a54;
const ESC = 1;
// Resume points immediately after the six input waits in IMaison_Ext's
// tutorial schedules. iVerificationTouches remains live even between waits.
const LAKE_INPUT = new Set([0x13f28, 0x143b8, 0x1561c, 0x15a74, 0x15f1c, 0x17b38]);

export function installCutscenes(m, h) {
  const word = p => m.u32[p >>> 2];
  const setWord = (p, value) => { m.u32[p >>> 2] = value; };
  const aiBlock = () => {
    const table = word(BLOCKS + 0x11 * 4);
    if (!table || table + 0x20 > m.u8.length) return 0;
    const base = word(table + 16);
    return base && base + 0x2200 <= m.u8.length ? base : 0;
  };
  const node = (p, kind, operand, depth = 1) =>
    word(p) === operand && m.u8[p + 7] === kind && m.u8[p + 6] === depth;
  const setCursor = (intelligence, cursor) => {
    m.u8[intelligence + 0x21] = 0;
    setWord(intelligence + 4, cursor);
  };
  const sequences = ['en','fr','de'].includes(h.locale) ?
    {...storySequences,...multilingualOverrides} : storySequences;
  const wallTime = h.nowMs;
  let speed = 1, elapsedOffset = 0, speedStart = 0, previousInterval;
  // Changing the playback rate preserves elapsed guest time at both edges.
  function setSpeed(next) {
    if (next === speed) return;
    const now = wallTime();
    elapsedOffset += (now - speedStart) * (speed - 1);
    speedStart = now;
    if (next > 1) previousInterval = h.frameInterval;
    h.frameInterval = next > 1 ? 1 : previousInterval;
    speed = next;
    h.nowMs = () => {
      const wall = wallTime();
      return wall + elapsedOffset + (wall - speedStart) * (speed - 1);
    };
    h.clearAudio?.();
    h.setPCMPlaybackRate?.(speed);
  }
  function inLevel(scene) {
    const rows = sequences[scene];
    if (!rows || word(0x5b9394) || word(0x5b65d4)) return null;
    const table = word(BLOCKS + 0x11 * 4);
    if (!table || table + 32 > m.u8.length) return null;
    const base = word(table + 16), fixed = word(table);
    if (!fixed || !base) return null;
    // IMaison_Ext calls iVerificationTouches and waits for the selected pet or
    // requested trick. Its own schedule stays active while that input is due.
    if (scene === 'envir_maison_lac') {
      const cursor = word(base + 0x17da0 + 4) - base;
      if (LAKE_INPUT.has(cursor) && m.u8[base + 0x17da0 + 0x21]) return null;
    }
    const alexRule = word(fixed + 0x99d4 + 8) - fixed;
    if (alexRule === 0x1678 || alexRule === 0x1780) return null;
    for (const [actor, behavior, begin, end] of rows) {
      if (word(base + actor + 8) !== base + behavior) continue;
      // ChangeMyComport switches directly between scheduled parts of the
      // same story before its next blocking node installs a resume cursor.
      const continuing = accepted && current?.story && current.scene === scene &&
        current.base === base && current.actor === actor;
      if (!continuing && !m.u8[base + actor + 0x21]) continue;
      const cursor = word(base + actor + 4) - base;
      if ((cursor >= begin && cursor <= end) || (continuing && !word(base + actor + 4))) return {scene, base, actor, behavior, story: true};
    }
    return null;
  }
  function owner() {
    const state = m.u8[MOTOR];
    if (state === 0x17) return { scene: 'credits', base: 0 };
    if (state !== 9) return null;
    const scene = m.cstr(MOTOR + 1).toLowerCase();
    if (scene !== 'conclusion' && scene !== 'env_intro') return inLevel(scene);
    const base = aiBlock();
    if (!base) return null;
    if (scene === 'env_intro') {
      if (accepted && current?.scene === scene && current.base === base) return current;
      const introBehavior = word(base + 0x14b0 + 8) - base;
      if (word(base + 0x3b8 + 8) !== base + 0x50 || m.u8[base + 0x3b8 + 0x21] ||
          introBehavior < 0x694 || introBehavior >= 0x6d0 || !node(base + 0xb4, 1, 10, 2) ||
          !node(base + 0xcc, 0, 0, 2) || !node(base + 0xd4, 1, 0x76, 3)) return null;
    } else {
      const cursor = word(base + 0x314 + 4) - base;
      if (word(base + 0x314 + 8) !== base + 0x224 ||
          cursor < 0x260 || cursor > 0x2d0 || (cursor - 0x260) % 16 ||
          !m.u8[base + 0x314 + 0x21] || !node(base + 0x2d0, 4, 0xdd) ||
          !node(base + 0x300, 4, 0x150)) return null;
    }
    return {scene, base};
  }

  let serial = 0, current = null, accepted = false, escape = null, soundFinish = 0;
  let waitingForSound = null;
  function refresh() {
    const live = owner();
    if (live?.scene !== current?.scene || live?.base !== current?.base ||
        live?.actor !== current?.actor) {
      if (speed !== 1) restorePresentationWaits();
      setSpeed(1);
      current = live ? {...live, token: live.scene + '-' + ++serial} : null;
      accepted = false;
    }
    return current;
  }
  // The native AI asks each meta-action's completion function once per tick.
  // Keep the initiator, interpreter stack, script PC and return path live.
  // Only passive presentation waits finish unconditionally. The first lake
  // approach has a known waypoint, and still uses its native arrival check.
  // Event delivery and player-dependent boolean waits use the retail code.
  const waitChecks = new Map();
  let activeActor = 0, participants = new Set(), speechStart, waypointVectors;
  function finishLakeApproach(object) {
    if (current?.scene !== 'envir_maison_lac' || object !== word(0x71c328) ||
        word(activeActor + 4) !== current.base + 0x13354) return;
    const waypoint = h.runCallback(0x511ef0, [0, object]);
    if (waypoint !== current.base + 0x14a4) return;
    // GoToWPXY ignores the waypoint's height and keeps the actor on the
    // ground. Move this specific approach to its endpoint before polling
    // the original dynamics callback and its arrival handshake.
    waypointVectors ??= m.lowAlloc(24);
    const matrix = word(object + 0x24);
    h.runCallback(0x4fd9e0, [waypoint, waypointVectors]);
    h.runCallback(0x4b04f0, [matrix, waypointVectors + 12]);
    setWord(waypointVectors + 8, word(waypointVectors + 20));
    h.runCallback(0x4b04b0, [matrix, waypointVectors]);
    h.runCallback(0x4eddd0, [object]);
  }
  function installPresentationWaits(live) {
    activeActor = live.base + live.actor;
    const table = word(BLOCKS + 6 * 4);
    const soBase = table && word(table + 32);
    participants = new Set(speechActors[live.scene].map(offset => soBase + offset));
    participants.add(word(0x71c328));
    // StartSpeech normally parses one literal lip-sync reference, consumes
    // the ultra-operator's target and starts sound event 0x726b84. A skipped
    // line completes without opening the audio file. Dynamic operands still
    // take the original interpreter path.
    const speechSlot = 0x5d53b8 + 44;
    if (!speechStart) {
      const original = word(speechSlot);
      const replacement = m.makeThunk('Cinematic speech', 0, esp => {
        const self = word(esp + 4), operand = word(esp + 8);
        const target = word(0x6e1768) || self;
        if (participants.has(target) && m.u8[operand + 7] === 0x15) {
          if (target !== self) setWord(0x6e1768, 0);
          return operand + 8;
        }
        return m.withNativeContext(() => m.call(original, [self, operand]));
      });
      speechStart = {original, replacement};
    }
    setWord(speechSlot, speechStart.replacement);
    for (const action of [6, 7, 8, 9, 26, 0x25, 0x44]) {
      const slot = 0x5da86c + action * 60;
      let check = waitChecks.get(slot);
      if (!check) {
        const original = word(slot);
        const replacement = m.makeThunk('Cinematic presentation wait ' + action, 0, esp => {
          const object = word(esp + 4), perso = word(object + 4), brain = word(perso + 16);
          const mind = brain && word(brain);
          const body = perso && word(perso);
          const speaking = participants.has(object) && body && word(body + 0x1a4);
          if (action === 26) finishLakeApproach(object);
          else if (speed > 1 && (speaking || object === word(0x71c328) || (mind && word(mind + 4) === activeActor))) return 4;
          return m.withNativeContext(() => m.call(original, [object]));
        });
        check = {original, replacement};
        waitChecks.set(slot, check);
      }
      setWord(slot, check.replacement);
    }
  }
  function restorePresentationWaits() {
    for (const [slot, check] of waitChecks) setWord(slot, check.original);
    if (speechStart) setWord(0x5d53b8 + 44, speechStart.original);
    activeActor = 0; participants.clear();
  }
  function stopStorySpeech() {
    // Proc_LSY_StopSpeech calls this routine with the speaker's super-object.
    // It stops the retail sound event and clears the lip-sync record, so the
    // speaker's own script acknowledges completion on its next update.
    for (const object of participants) {
      const perso = word(object + 4), body = perso && word(perso);
      if (body && word(body + 0x1a4)) h.runCallback(0x431050, [object]);
    }
  }
  function finishStoryFade() {
    // Proc_ExecuteFade stores its target in 0x70b0cc. Apply the same alpha
    // the retail fade update would reach, including transparent fade-outs.
    const material = word(0x5e3c58);
    if (!word(0x5e3c48) || !material) return;
    const target = word(0x70b0cc);
    h.runCallback(0x4849d0, [material, target]);
    setWord(0x5e3c48, 0);
    if (!target) setWord(0x5e3c4c, 0);
  }
  function finishEnding(base) {
    // The sound actor hands music back to iDummyDJ before going idle.
    // Once that handoff runs, the cinematic actor executes its original
    // action, listener, save-menu and credits procedures in order.
    setCursor(base + 0x314, base + 0x2d0);
  }
  function stopEndingSpeech(base) {
    const sound = base + 0x1c74;
    if (word(sound + 8) !== base + 0x1a14) return false;
    if (!soundFinish) soundFinish = m.lowAlloc(24 + (0x1c18 - 0x1be8));
    // The first two nodes are the sound script's existing ultra-operator
    // and its iConclusion target. StopSpeech uses that same target and
    // stops the original lip-sync voice. The remainder is its original
    // terminal music handoff including the normal ChangeMyComport to idle.
    m.u8.copyWithin(soundFinish, base + 0x1a70, base + 0x1a88);
    setWord(soundFinish + 16, 0x57);
    m.u8.copyWithin(soundFinish + 24, base + 0x1be8, base + 0x1c18);
    setCursor(sound, soundFinish);
    waitingForSound = {base};
    return true;
  }
  h.cutscenes = {
    get speed() { return speed; },
    poll() {
      if (speed > 1 && current?.story && current.base === aiBlock()) {
        stopStorySpeech();
        finishStoryFade();
      }
      const live = refresh();
      if (escape && (!live || live.token !== escape.token ||
          (word(FRAME) - escape.frame >>> 0) >= 4)) {
        h.key(ESC, false);
        escape = null;
      }
      if (waitingForSound) {
        const {base} = waitingForSound;
        if (!live || live.scene !== 'conclusion' || live.base !== base) waitingForSound = null;
        else if (word(base + 0x1c74 + 8) === base + 0x1a20) {
          finishEnding(base);
          waitingForSound = null;
        }
      }
      return accepted ? null : live?.token ?? null;
    },
    request(token) {
      const live = refresh();
      if (!live || !token || live.token !== token || accepted) return false;
      if (live.story) {installPresentationWaits(live); setSpeed(16);}
      else if (live.scene === 'conclusion') {
        if (!stopEndingSpeech(live.base)) finishEnding(live.base);
        setSpeed(16);
      } else if (live.scene === 'env_intro') {
        // Enter the authored Escape branch at its new-game/replay decision.
        // The script still restores the DJ, camera and save controls and selects
        // the destination. No physical modifier or key edge is required.
        setCursor(live.base + 0x3b8, live.base + 0xcc);
        setSpeed(16);
      } else {
        if (h.keys[ESC]) return false;
        escape = {token, frame: word(FRAME)};
        h.key(ESC, true);
      }
      accepted = true;
      return true;
    }
  };
  return h.cutscenes;
}
