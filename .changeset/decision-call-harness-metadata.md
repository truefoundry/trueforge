---
'@truefoundry/trueforge': patch
---

Decision-model calls now carry the server-generated `tfg.session_id`, `tfg.turn_id`, and `tfg.agent_id`. Names and caller request metadata stay off those calls, because the classifier is shared across tenants.
