/**
 * Names of the assistant's tools, shared by the server (approval policy) and
 * the browser (how a tool call is rendered). No server imports here.
 */

/**
 * Tools that need the admin's approval before they run: everything that
 * writes, plus reads that would send private or bulk data to the AI model.
 */
export const APPROVAL_TOOLS = [
  // users
  "setBalance",
  "adjustBalance",
  "createUser",
  "updateUserProfile",
  "setUserRole",
  "resetUserPassword",
  "signOutUser",
  "resetTwoFactor",
  "banUser",
  "unbanUser",
  "deleteUser",
  // config
  "editConfig",
  "addModels",
  "removeModels",
  // stack
  "redeploy",
  "restartService",
  "setEnvVars",
  // chats and raw data
  "getServiceLog",
  "getDeploymentLog",
  "readConversation",
  "deleteConversation",
  "findDocuments",
  "updateDocument",
  "deleteDocument",
] as const;

export type ApprovalToolName = (typeof APPROVAL_TOOLS)[number];

/** Approval-gated tools that only read; completing one does not change what the pages show. */
export const GATED_READS: ReadonlySet<string> = new Set(["getServiceLog", "getDeploymentLog", "readConversation", "findDocuments"]);

export const READ_LABELS: Record<string, string> = {
  listUsers: "Looking up users",
  getUser: "Reading user details",
  listBans: "Checking bans",
  getUsage: "Reading usage",
  getBalance: "Checking balance",
  readConfig: "Reading librechat.yaml",
  listModels: "Reading configured models",
  listProviderModels: "Asking the provider for its models",
  getDeployStatus: "Checking deploy status",
  listServices: "Checking services",
  listEnvVars: "Reading environment variable names",
  listConversations: "Listing conversations",
  listCollections: "Listing database collections",
};
