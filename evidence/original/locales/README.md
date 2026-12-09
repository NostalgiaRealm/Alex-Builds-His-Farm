# Original-language runtime checks

The reference runs on 9 December 2026 used separate Wine 11.22 Staging prefixes, virtual 640×480 desktops and recording sinks for English, French, German, Spanish and Brazilian Portuguese. Each had its matching CD mounted read-only and its own installed level and audio overlays. The Direct3D executable SHA-256 was 01998d8f5fc2636e629f31fd323a97faab822e479133fd95b91c2a5c0f7fc962. The Dutch reference is in the parent directory.

In all five runs the original main menu showed the localized labels. Enter started a new game, and typing a name started the original in-engine introduction. It completed naturally into envir_maison_lac. Each run opened the installed language's Bnk_13 and ALAAIN01–05. The recorded mix of the introduction independently matches speech files ALAAIN03 through ALAAIN05. Each locale directory includes the input timestamps in `actions.jsonl` and the audio comparison in `intro-match.json`. The full working capture also recorded native file opens, including the game's CD checks.

After the lake tutorial invited the player to choose Oscar, Space was held for 220 ms. Oscar appeared on the green board. The camera, dog and actor animations continued, and Alex spoke the localized ALXXXX07 instruction. Return continued the activity. The before/after screenshots retain the interaction and its HUD effect.

| Locale | Observed main menu and new game | Highest waveform correlation with its own ALXXXX07 | Highest with any other supplied language |
| --- | --- | ---: | ---: |
| English | Play, New Game | 0.9836 | 0.5720 |
| Français | Jouer, Nouvelle Partie | 0.7562 | 0.414 |
| Deutsch | Spielen, Neues Spiel | 0.9940 | 0.367 |
| Español | Jugar, Nueva partida | 0.9657 | 0.444 |
| Português (Brasil) | Jogar, Novo jogo | 0.9815 | 0.450 |

The two non-overlapping source windows were taken from different halves of each utterance. Both windows gave consistent playback onset times for the selected language. Selection audio begins about 3.74–4.22 seconds into its 22-second recording, including the pre-input lead-in. Each saved `selection-match.json` includes the source digest, scores, per-window onset estimates and asset path. `selection-locale-comparison.json` compares each of the five recordings to all six editions of that instruction. Browser runtime checks require a separate execution.

In each language directory, `menu.png` and `new-game.png` show the original choices, `before-select.png` shows Oscar ready to select, and `dog-on-board.png` and `dog-trick.png` capture the subsequent state. The original-game output is in `dog-on-board.flac` and `second-conversation.flac`. Run the following from the project root to repeat an individual comparison.

```bash
python3 tools/media-match-voice.py fr evidence/original/locales/fr/dog-on-board.flac alxxxx07
python3 tools/media-match-voice.py es evidence/original/locales/es/second-conversation.flac alaain03 alaain04 alaain05
```
