// Defaults for a standalone installation.
export const looksTown = null;
export const projectCheckout = "workspace";
export const regionGroups = null;
export const projectLabel = { name: "All repositories", group: "Workspace" };
export const feedback = null;
export const telegramSecret = "CIV_TELEGRAM_BOT_TOKEN";
export const courierDefault = null;
export const syncGoalsDefault = false;
export const ompFallback = null;
export const tsttDir = ".local/share/agent-civ/tstt";
export const tsttModel = "models/cohere_nano.q8.tstt";
export const sidecarTinyCloud = null;
export const diskAdvice = "Put large temporary builds and test data in a dedicated directory with enough free space. Keep work and evidence elsewhere, and remove only that temporary directory when finished. Coordinate heavy jobs on shared machines.";
export const reservedSecretScopes = [];
export const feedLabDatabase = "xyz.example.feed/fixtures/output_";
export const advisorProfileExamples = [];
export const skillDirectories = [[".agents/skills", "agents"]];

export const readingBootstrap = null;
export const requireProtectedInstall = true;
