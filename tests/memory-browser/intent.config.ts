import config from "./playwright.config";
export default { ...config, testMatch: ["**/memory-browser/intent.spec.ts"] };
