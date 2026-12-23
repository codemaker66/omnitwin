import { useEffect, useId, useRef, useState, type ReactElement, type RefObject } from "react";
import {
  BILLING_PROVIDERS,
  BILLING_RECORD_INCOMPLETE,
  ONBOARDING_PROJECT_STATUSES,
  OPERATOR_REVIEW_STATES,
  PROVIDER_VERIFICATION_STATUSES,
  type OnboardingProject,
  type OnboardingSummary,
  type Workspace,
  type WorkspaceEntitlement,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { billingAsItStands, reviewAsItStands, updateOnboardingProject, verifyWorkspaceEntitlement } from "../../api/onboarding.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { answerUnknown } from "./answer-unknown.js";
import { LEFT_BLANK, notSavedWords, savedElsewhereWords } from "./changed-elsewhere.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "./desk-words.js";
import { tellDeskOnScreen } from "./left-save.js";
import { changedByBoth, changeRecord, withChanges, type Changes } from "./record-changes.js";
import {
  billingChange,
  billingDraft,
  billingFields,
  holdsChange,
  reviewChange,
  reviewFields,
  type BillingFields,
  type ReviewFields,
  type SetupRecord,
  type SetupWords,
} from "./setup-unsaved.js";

// ---------------------------------------------------------------------------
// A client's setup review and billing record, for the platform's own
// administrators. Each form holds only what the person has changed, over the
// record as it was last read: a save sends that and nothing else, and what a
// colleague saved in another field stands. What is typed stays the person's
// until it is saved or discarded (desk-words.ts), whatever client they open.
// ---------------------------------------------------------------------------

export type SetupForm = "review" | "billing";
const TITLES: Readonly<Record<SetupForm, string>> = { review: "Setup review", billing: "Billing verification" };

const labelize = (value: string): string => value.replace(/_/g, " ");
const REVIEW_TEXTS = ["currentStep", "evidenceNote"] as const;
const REFERENCES = [
  { field: "providerCustomerRef", label: "Customer reference", typed: (value: string): Partial<BillingFields> => ({ providerCustomerRef: value }) },
  { field: "providerEntitlementRef", label: "Entitlement reference", typed: (value: string): Partial<BillingFields> => ({ providerEntitlementRef: value }) },
  { field: "providerEvidenceRef", label: "Provider evidence reference", typed: (value: string): Partial<BillingFields> => ({ providerEvidenceRef: value }) },
] as const;

/** Under a field that was changed elsewhere too: what was saved there. */
function Elsewhere({ id, saved }: { readonly id: string; readonly saved: string }): ReactElement {
  return <small id={id} className="onboarding-elsewhere">{savedElsewhereWords(saved.trim() === "" ? LEFT_BLANK : saved)}</small>;
}

/** A form over a record: what it shows, and what the person has changed. */
function setupForm<Fields extends object>(
  workspace: Workspace, standing: Fields | null, kept: SetupWords<Fields> | null, keep: (words: SetupWords<Fields> | null) => void,
): { readonly changes: Changes<Fields>; readonly both: readonly (keyof Fields)[]; readonly set: (patch: Partial<Fields>) => void } {
  const changes = kept?.changes ?? [];
  return {
    changes,
    both: standing === null ? [] : changedByBoth(standing, changes).map(({ field }) => field),
    set: (patch) => {
      if (standing === null) return;
      const next = changeRecord(standing, changes, patch);
      keep(next.length === 0 ? null : { workspaceId: workspace.id, workspaceName: workspace.name, changes: next, sending: kept?.sending ?? false });
    },
  };
}

/** What can be done with a form that has been changed. */
function FormActions({ form, workspace, busy, disabled, unsaved, both, onSave, onDiscard }: {
  readonly form: SetupForm; readonly workspace: Workspace; readonly busy: boolean; readonly disabled: boolean;
  readonly unsaved: boolean; readonly both: boolean; readonly onSave: () => void; readonly onDiscard: () => void;
}): ReactElement {
  const what = form === "review" ? "setup review" : "billing verification";
  return <>
    <div role="status">
      {both ? <p className="onboarding-note">This was changed elsewhere too. If you save, yours takes the place of what was saved there.</p>
        : unsaved && !busy ? <p className="onboarding-note">Not saved yet. It stays here until you save or discard it.</p> : null}
    </div>
    <div className="onboarding-form-actions">
      <button type="button" className="onboarding-button onboarding-button--secondary" disabled={disabled} aria-busy={busy} aria-label={`Save ${what} for ${workspace.name}`} onClick={onSave}>
        {busy && <ActivityIndicator size={18} />}{busy ? form === "review" ? "Saving review…" : "Saving verification…" : `Save ${what}`}</button>
      {unsaved && <button type="button" className="onboarding-button onboarding-button--text" aria-label={`Discard changes to the ${what} for ${workspace.name}`} onClick={onDiscard}>Discard changes</button>}
    </div>
  </>;
}

interface Typed {
  readonly field: PropertyKey;
  readonly now: unknown;
}

/** What one press of Save sends, and how its end is judged. */
interface Step {
  /** Sends it, and gives the record as it then stands. */
  readonly send: () => Promise<SetupRecord>;
  /** Kept with the words, so that a page come back to knows of a save still on its way. */
  readonly mark: (sending: boolean) => void;
  /** The record as the server says it stands, from a refusal that shows it. */
  readonly refusedOver: (caught: unknown) => OnboardingProject | WorkspaceEntitlement | null;
  /** Whether the record, read again, holds what was sent. */
  readonly landed: (summary: OnboardingSummary) => boolean;
  /** Lets go of the words that were sent; any typed since stay. */
  readonly settle: () => void;
}

export function OnboardingSetupControls({ workspace, project, entitlement, focusOn = null, onRecord, onChanged, onBusy }: {
  readonly workspace: Workspace; readonly project?: OnboardingProject; readonly entitlement?: WorkspaceEntitlement;
  /** The form to go to as the client opens: the person asked for it by name. */
  readonly focusOn?: SetupForm | null;
  /** Puts a record on the page as the server has just told it. */
  readonly onRecord: (record: SetupRecord) => void;
  /** Reads everything again; null when it could not be read. */
  readonly onChanged: () => Promise<OnboardingSummary | null>; readonly onBusy: (busy: boolean) => void;
}): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  const addToast = useToastStore((state) => state.addToast);
  const id = useId();
  const [keptReview, keepReview] = useDeskWords("review", project?.id ?? "");
  const [keptBilling, keepBilling] = useDeskWords("billing", entitlement?.id ?? "");
  const [open, setOpen] = useState(() => keptReview !== null || keptBilling !== null || focusOn !== null);
  const [saving, setSaving] = useState<SetupForm | null>(null);
  // One sent from this page before it was left and come back to holds the forms too.
  const busy = saving ?? (keptReview?.sending === true ? "review" : keptBilling?.sending === true ? "billing" : null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);
  /** Where the keyboard was as a save began: the fields are held while it
   *  runs, which takes the focus from them. */
  const pressed = useRef<HTMLElement | null>(null);
  const here = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const billingHeading = useRef<HTMLHeadingElement>(null);
  const headings: Readonly<Record<SetupForm, RefObject<HTMLHeadingElement>>> = { review: reviewHeading, billing: billingHeading };

  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => {
    if (focusOn !== null) (focusOn === "review" ? reviewHeading : billingHeading).current?.focus();
  }, [focusOn]);

  useEffect(() => {
    if (busy !== null) return;
    if (document.activeElement === document.body) pressed.current?.focus();
    pressed.current = null;
  }, [busy]);

  const reviewStanding = project === undefined ? null : reviewFields(project);
  const billingStanding = entitlement === undefined ? null : billingFields(entitlement);
  const review = setupForm<ReviewFields>(workspace, reviewStanding, keptReview, (words) => { setNotice(null); keepReview(words); });
  const billing = setupForm<BillingFields>(workspace, billingStanding, keptBilling, (words) => { setNotice(null); keepBilling(words); });
  const reviewDraft = reviewStanding === null ? null : withChanges(reviewStanding, review.changes);
  const billed = billingStanding === null ? null : billingDraft(billingStanding, billing.changes);
  const providerValid = billed === null || billed.providerVerificationStatus !== "provider_verified"
    || (billed.billingProvider !== "none" && REFERENCES.some(({ field }) => billed[field].trim() !== ""));

  // Said whoever recorded it: an agreement a colleague made meanwhile is ended
  // by a provider no longer verified, though this person never saw the tick.
  const endsAccess = billingStanding?.accessEnforced === true && billed?.accessEnforced === false;

  /** Lets go of what was sent. Words typed since, at the same record opened
   *  again while it travelled, stay. */
  const settle = (form: SetupForm, record: string, sent: readonly Typed[]): void => {
    const isSent = (change: Typed): boolean => sent.some((one) => one.field === change.field && one.now === change.now);
    if (form === "review") amendWords(person, "review", record, (words) => ({ ...words, changes: words.changes.filter((change) => !isSent(change)) }));
    else amendWords(person, "billing", record, (words) => ({ ...words, changes: words.changes.filter((change) => !isSent(change)) }));
    if (recallWords(person, form, record)?.changes.length === 0) keepWords(person, form, record, null);
  };

  /** What the press would send; null when nothing was changed. */
  const stepOf = (form: SetupForm): Step | null => {
    if (form === "review") {
      const change = project === undefined ? null : reviewChange(project, review.changes);
      if (project === undefined || change === null) return null;
      const sent = review.changes;
      return {
        send: async () => ({ project: await updateOnboardingProject(project.id, change) }),
        mark: (sending) => { amendWords(person, "review", project.id, (words) => ({ ...words, sending })); },
        refusedOver: reviewAsItStands,
        landed: ({ projects }) => projects.some((one) => one.id === project.id && holdsChange(one, change)),
        settle: () => { settle("review", project.id, sent); },
      };
    }
    const change = entitlement === undefined ? null : billingChange(entitlement, billing.changes);
    if (entitlement === undefined || change === null) return null;
    const sent = billing.changes;
    return {
      send: async () => ({ entitlement: await verifyWorkspaceEntitlement(entitlement, change) }),
      mark: (sending) => { amendWords(person, "billing", entitlement.id, (words) => ({ ...words, sending })); },
      refusedOver: billingAsItStands,
      landed: ({ entitlements }) => entitlements.some((one) => one.id === entitlement.id && holdsChange(one, change)),
      settle: () => { settle("billing", entitlement.id, sent); },
    };
  };

  /** What came of a save: on the page, or as a notice of the person's own
   *  once they have left the page. */
  const tellSaved = (form: SetupForm, text: string): void => {
    if (here.current) setNotice(text);
    else addToast(`${TITLES[form]} for ${workspace.name}: ${text}`, "success", { person });
  };
  const tellNotSaved = (form: SetupForm, text: string, away = text): void => {
    if (here.current) setError(text);
    else addToast(`${TITLES[form]} for ${workspace.name}: ${away} What you typed is kept under Clients & access.`, "error", { person, stay: true });
  };

  const save = async (form: SetupForm): Promise<void> => {
    if (lock.current || busy !== null) return;
    setError(null);
    setNotice(null);
    const step = stepOf(form);
    if (step === null) {
      setNotice("Nothing here has been changed, so there is nothing to save.");
      return;
    }
    pressed.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lock.current = true;
    setSaving(form);
    onBusy(true);
    step.mark(true);
    /** The record as the server has just told it. */
    let told: SetupRecord | null = null;
    try {
      told = await step.send();
      onRecord(told);
      step.settle();
      tellSaved(form, form === "review" ? "Setup review saved." : "Billing verification saved.");
      if (here.current) await onChanged();
    } catch (failure) {
      const stands = step.refusedOver(failure);
      if (stands !== null) {
        told = "evidenceNote" in stands ? { project: stands } : { entitlement: stands };
        onRecord(told);
      }
      const now = await onChanged();
      if (answerUnknown(failure)) {
        if (now !== null && step.landed(now)) {
          step.settle();
          tellSaved(form, "Saved. The answer did not say so, but the record, read again, shows what you typed.");
        } else {
          tellNotSaved(form, `${whatCame(failure)} ${now === null
            ? "Nobody can tell whether this was saved: the record could not be read again. When the connection is back, press Refresh to see what is recorded."
            : "The record, read again just now, does not show your change."} Saving again is safe: it is never saved twice.`);
        }
      } else if (stands !== null) {
        tellNotSaved(form, overtakenWords(form, failure, stands), "It was changed elsewhere after it was opened here, so nothing was saved.");
      } else {
        const why = sentence(failure, "The change was refused.");
        tellNotSaved(form, `${why} Nothing was saved, and what you typed is still here.`, `${why} Nothing was saved.`);
      }
    } finally {
      step.mark(false);
      lock.current = false;
      setSaving(null);
      onBusy(false);
      // The page has been left: the one on screen, if it was come back to, is told.
      if (!here.current) tellDeskOnScreen("clients", { person, venueId: null }, told);
    }
  };

  const discard = (form: SetupForm): void => {
    if (form === "review") keepReview(null);
    else keepBilling(null);
    setError(null);
    setNotice(null);
    headings[form].current?.focus();
  };

  const hint = (field: string): string => `${id}-${field}`;
  const unsaved = (keptReview !== null && busy !== "review") || (keptBilling !== null && busy !== "billing");
  return <details className="onboarding-details" open={open} onToggle={(event) => { setOpen(event.currentTarget.open); }}>
    <summary>Setup review and billing{unsaved && <span className="onboarding-unsaved">Not saved yet</span>}</summary>
    <p className="onboarding-note">These are records for the setup team. A review or a billing state does not stop or allow anyone's sign-in.</p>
    <fieldset disabled={busy !== null} className="onboarding-fieldset"><div className="onboarding-create-grid">
      <div className="onboarding-fields"><h3 ref={reviewHeading} tabIndex={-1}>Setup review</h3>{reviewStanding === null || reviewDraft === null ? <p>No setup review is recorded.</p> : <>
        <label className="onboarding-field"><span>Project status</span><select aria-label={`Project status for ${workspace.name}`} value={reviewDraft.status}
          aria-describedby={review.both.includes("status") ? hint("status") : undefined} onChange={(event) => {
            const value = ONBOARDING_PROJECT_STATUSES.find((status) => status === event.target.value); if (value !== undefined) review.set({ status: value });
          }}>{ONBOARDING_PROJECT_STATUSES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select>
          {review.both.includes("status") && <Elsewhere id={hint("status")} saved={labelize(reviewStanding.status)} />}</label>
        <label className="onboarding-field"><span>Operator review</span><select aria-label={`Operator review for ${workspace.name}`} value={reviewDraft.operatorReviewState}
          aria-describedby={review.both.includes("operatorReviewState") ? hint("operatorReviewState") : undefined} onChange={(event) => {
            const value = OPERATOR_REVIEW_STATES.find((status) => status === event.target.value); if (value !== undefined) review.set({ operatorReviewState: value });
          }}>{OPERATOR_REVIEW_STATES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select>
          {review.both.includes("operatorReviewState") && <Elsewhere id={hint("operatorReviewState")} saved={labelize(reviewStanding.operatorReviewState)} />}</label>
        {REVIEW_TEXTS.map((field) => {
          const label = field === "currentStep" ? "Current step" : "Evidence note";
          const said = { "aria-label": `${label} for ${workspace.name}`, value: reviewDraft[field], "aria-describedby": review.both.includes(field) ? hint(field) : undefined };
          return <label key={field} className="onboarding-field"><span>{label}</span>{field === "currentStep"
            ? <input {...said} maxLength={240} onChange={(event) => { review.set({ currentStep: event.target.value }); }} />
            : <textarea {...said} maxLength={1000} onChange={(event) => { review.set({ evidenceNote: event.target.value }); }} />}
            {review.both.includes(field) && <Elsewhere id={hint(field)} saved={reviewStanding[field]} />}</label>;
        })}
        <FormActions form="review" workspace={workspace} busy={busy === "review"} disabled={reviewDraft.currentStep.trim() === ""} unsaved={keptReview !== null}
          both={review.both.length > 0} onSave={() => { void save("review"); }} onDiscard={() => { discard("review"); }} />
      </>}</div>
      <div className="onboarding-fields"><h3 ref={billingHeading} tabIndex={-1}>Provider verification</h3>{billingStanding === null || billed === null ? <p>No billing arrangement is recorded.</p> : <>
        <label className="onboarding-field"><span>Billing provider</span><select aria-label={`Billing provider for ${workspace.name}`} value={billed.billingProvider}
          aria-describedby={billing.both.includes("billingProvider") ? hint("billingProvider") : undefined} onChange={(event) => {
            const value = BILLING_PROVIDERS.find((provider) => provider === event.target.value); if (value !== undefined) billing.set({ billingProvider: value });
          }}>{BILLING_PROVIDERS.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select>
          {billing.both.includes("billingProvider") && <Elsewhere id={hint("billingProvider")} saved={labelize(billingStanding.billingProvider)} />}</label>
        <label className="onboarding-field"><span>Provider status</span><select aria-label={`Provider status for ${workspace.name}`} value={billed.providerVerificationStatus}
          aria-describedby={billing.both.includes("providerVerificationStatus") ? hint("providerVerificationStatus") : undefined} onChange={(event) => {
            const value = PROVIDER_VERIFICATION_STATUSES.find((status) => status === event.target.value);
            if (value !== undefined) billing.set({ providerVerificationStatus: value, accessEnforced: value === "provider_verified" && billed.accessEnforced });
          }}>{PROVIDER_VERIFICATION_STATUSES.map((value) => <option key={value} value={value}>{labelize(value)}</option>)}</select>
          {billing.both.includes("providerVerificationStatus") && <Elsewhere id={hint("providerVerificationStatus")} saved={labelize(billingStanding.providerVerificationStatus)} />}</label>
        {REFERENCES.map(({ field, label, typed }) => <label key={field} className="onboarding-field"><span>{label}</span>
          <input aria-label={`${label} for ${workspace.name}`} value={billed[field]} maxLength={240} aria-describedby={billing.both.includes(field) ? hint(field) : undefined}
            onChange={(event) => { billing.set(typed(event.target.value)); }} />
          {billing.both.includes(field) && <Elsewhere id={hint(field)} saved={billingStanding[field]} />}</label>)}
        <label className="onboarding-checkbox"><input type="checkbox" aria-label={`Managed access agreed for ${workspace.name}, recorded only`} checked={billed.accessEnforced} disabled={billed.providerVerificationStatus !== "provider_verified"}
          aria-describedby={endsAccess ? hint("accessEnforced") : undefined} onChange={(event) => { billing.set({ accessEnforced: event.target.checked }); }} />Managed access agreed (recorded only)</label>
        {endsAccess && <p id={hint("accessEnforced")} className="onboarding-note">It is recorded as agreed now. Saving this records that it no longer is.</p>}
        {!providerValid && <p className="onboarding-error">Verified provider state requires a real provider plus at least one evidence reference.</p>}
        <FormActions form="billing" workspace={workspace} busy={busy === "billing"} disabled={!providerValid} unsaved={keptBilling !== null}
          both={billing.both.length > 0} onSave={() => { void save("billing"); }} onDiscard={() => { discard("billing"); }} />
      </>}</div>
    </div></fieldset>{error !== null && <p className="onboarding-error" role="alert">{error}</p>}{notice !== null && <p role="status" className="onboarding-success">{notice}</p>}
  </details>;
}

/** The server's own words, as one sentence. */
function sentence(failure: unknown, otherwise: string): string {
  const said = failure instanceof Error ? failure.message.trim() : "";
  return said === "" ? otherwise : said.replace(/[.]?$/u, ".");
}

/** What came back of a save that nobody can tell the end of: nothing at all,
 *  or an answer that something went wrong. */
function whatCame(failure: unknown): string {
  if (!(failure instanceof ApiError)) return "The answer could not be read.";
  return failure.status === 0 ? "No answer came." : sentence(failure, "Something went wrong on the way.");
}

/** A change refused for what somebody else saved meanwhile. */
function overtakenWords(form: SetupForm, failure: unknown, stands: OnboardingProject | WorkspaceEntitlement): string {
  if (failure instanceof ApiError && failure.code === BILLING_RECORD_INCOMPLETE) {
    return "Nothing was saved: this billing record was changed elsewhere, and with your change it would not have what a verified provider needs. It is shown here as it stands, with what you typed.";
  }
  return notSavedWords(form === "review" ? "setup review" : "billing record", stands.updatedAt, Date.now());
}
