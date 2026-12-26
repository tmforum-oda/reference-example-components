## TMF632 v4/v5 upgrade check: chart 1.0.4 → 1.1.0

I installed chart 1.0.4 on a local ODA Canvas, seeded it through the v4 API (4 test-data documents, 6 documents with a v4-only value the migration drops), then upgraded to 1.1.0 with images built from this branch.

Every check passed.

| Check | Result | Detail |
| --- | --- | --- |
| helm upgrade | ✅ | partymanagement-1.0.4 rev 1 -> partymanagement-1.1.0 rev 2 (deployed) |
| ExposedAPI UIDs kept | ✅ | 3/3 kept |
| new ExposedAPIs ready | ✅ | pm1-partymanagement-party-management-v5 (ready) |
| all ExposedAPIs ready | ✅ | 4 ready |
| deployments | – | rolled: pm1-metricsapi, pm1-partymanagementapiv4; added: pm1-partymanagementapiv5; removed: none |
| Jobs | – | pm1-partymgmtinit untouched; pm1-roleinitialization untouched |
| listeners | ✅ | 2 before, 2 after; http://pm1-partymanagement-sm:4000/listener; http://idlistkey.canvas:5000/listener |
| migration log line | ✅ | pm1-partymanagementapiv4-799dc85df9-mx685: TMF632 migration done: 10 converted (0 with quarantined attributes), 0 left unchanged, 0 skipped  (seed expects 10 converted, 0 quarantined, 0 left unchanged) |
| MigrationQuarantine records | ✅ | 0/0 records |
| compatibility counter (migration) | ✅ | no migration series |
| read back: converted | ✅ | 4/4 |
| read back: dropped | ✅ | 6/6 |
| business events | ✅ | v4 PATCH 200: counter 0 -> 1; v5 PATCH 200: -> 2 |
| overlap: converted individual | ✅ | v5 GET 200; stored converted |
| overlap: dropped individual | ✅ | v5 GET 200; stored converted; dropped value gone |
| BDD suite through the Canvas gateway, seed present | ✅ | 99/99 scenarios (646 steps) |
| v4 CTK, seed present | ✅ | 23/23 requests, 354/354 assertions |
| v5 CTK, seed present | ✅ | 64/64 tests |

- Fixed on the way (first run): a change through v5 didn't reach the v4 listeners, the metrics listener among them. Behind the Canvas's /<release>-<component> prefix the v4 service gives its listeners _serviceGroup 'tmf-api/party', and the v5 publisher looked for 'party/v4'. docker-compose has no prefix, so the BDD suite didn't show it. Fixed in the skill's compat-core hub.js; the run above is with the fix.
- The seed has nothing to quarantine and nothing unconvertible: the reviewed TMF632 matrix has no v4-only-attr row and no string-to-number type change. It has one 'dropped' document per v4-only-drop row (I2, I6, I7, I9, I10, O6); the check reads the stored document after the migration, and the dropped values are gone.
- Chart 1.0.4's images (partymanagementapi:1.0.1, partymanagementinitialization:1.1.0) aren't published yet, because its PR is open, so the previous chart ran with images built from 4f900e8, tagged -local.
- Trap met: helm upgrade --reuse-values fails with 'nil pointer evaluating interface {}.enabled' at .Values.component.tmf632v5.enabled. The upgrade used a values file.
- CTKs: tmforumorg/tmf632-v4.0.0-ctk:1.0.2 (Newman) and tmforumorg/tmf632-v5.0.0-ctk:1.0.1 (Cypress, with its example payloads).

<!-- Draft for you to edit and post. Nothing has been posted. -->
