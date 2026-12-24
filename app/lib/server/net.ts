import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

// Node gives each address of a host a quarter of a second to answer before it
// tries the next, and then gives up. Far from a server, or through a proxy, a
// connection takes longer than that, and maps, weather and names never came.
setDefaultAutoSelectFamilyAttemptTimeout(2000);
