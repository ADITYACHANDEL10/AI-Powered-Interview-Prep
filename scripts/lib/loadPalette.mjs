/**
 * loadPalette.mjs — import the client's node catalogue outside a bundler.
 *
 * nodeCatalog.js imports icon components from 'lucide-react', which is not
 * resolvable from a bare `node` process, so tests cannot import it directly.
 * Duplicating the catalogue into the test would let the copy drift from the
 * real thing while the test kept passing, so loadClientModule evaluates the
 * actual source with only its icon import stubbed.
 *
 * The data under test — the `kind` strings that must match the grader's
 * vocabulary — is exactly what ships.
 */
import { loadClientModule } from './loadClientModule.mjs';

export function loadPalette() {
  return loadClientModule('client/src/components/canvas/nodeCatalog.js');
}

export default loadPalette;
