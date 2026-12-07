import { Agent, setGlobalDispatcher } from 'undici';

/*
 * No kept-alive connections in the tests. WP-CLI runs through execSync, which blocks the event loop
 * for seconds, so the client's idle-socket timer cannot fire while Apache and the mock close the same
 * idle socket after their 5s keep-alive; the next fetch then reuses a dead socket ("other side
 * closed"). A fresh connection per request costs nothing against localhost.
 */
setGlobalDispatcher(new Agent({ pipelining: 0 }));
