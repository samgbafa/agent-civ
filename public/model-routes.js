// The first segment is the Paseo provider. OMP's following segment is its account pool.
export const switchesInPlace = (from, to) => (from === 'omp' || from?.startsWith('omp/')) && to?.startsWith('omp/');
const USUAL_BACKUP = 'omp/openai-codex/gpt-6.2-sol';
/** The backups of a new town, until the player chooses others: one on accounts of its own. */
export const usualBackups = (model) => modelPool(model) === modelPool(USUAL_BACKUP) ? [] : [USUAL_BACKUP];
export const modelPool = (id) => /^(?:omp\/)?[^/]+/.exec(id ?? '')?.[0] ?? '';
