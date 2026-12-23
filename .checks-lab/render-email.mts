import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { enquiryNobodyIsToldOf } = await import(pathToFileURL(resolve("src/services/email-templates.tsx")).href);
const email = await enquiryNobodyIsToldOf({ venueName: "Trades Hall Glasgow", dashboardUrl: "https://example.test/dashboard" });
writeFileSync(`${process.env.LAB_OUT}/fallback-email.html`, email.html);
console.log(email.subject);
