# WA-18 regression preservation (source only)

Trace #48/#49/#53 vs merged #54, base 633797e52648f3f1dc991a19f7452c3a2265070d.

- Queue durability: reject unreadable/unsavable storage without promising retry; preserve confirmed HTTPS receipts; reject same-key cross-owner overwrite and suppress old-owner background notification.
- Trusted roles: client app_metadata only; server authority remains Core, no legacy Edge modification. Current Core #691 canonical scan-history assertion requires an existing owner-bound deterministic observation with matching payload and green observation result. Thus the obsolete #48 direct-RPC assumption of zero browser scan-history inserts cannot be ported literally. Retain the required observation; prohibit live browser-created green physical Gate rows. No claim of clearance from CTN-SO. Confirmed receipt display requires independent readback and matching key.
- HTTP 409: non-duplicate success-shaped body is never acknowledged, no confirmed history metadata; duplicate receipt still requires independent readback.
- Source changes limited to repairs required by these tests. No new endpoint or direct RPC, no migrations, no provider activation. Existing legacy Edge remains untouched; retirement requires independent verification that it is not deployed/authoritative. No older PR closure before full parity and review.
