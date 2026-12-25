// Every arm, join and exclusion of lapsedPeople, each with the edit that takes it out. An edit is [what stands there, what is put in its place]; what stands there must occur exactly once in the function.
// Used twice: on the statement (sensitivity.mjs, does a comparison notice it?) and on the source (arms-on-source.mjs, does a test of the project notice it?).
export const ARMS = [
  // whose addresses
  ["addr: their record's address", ['where oc."id" = c."id"', 'where false and oc."id" = c."id"']],
  ["addr: their further addresses", ['where op."contact_id" = c."id" and op."kind" = \'email\'', 'where false and op."contact_id" = c."id" and op."kind" = \'email\'']],
  ["addr: further addresses are e-mail only", ['where op."contact_id" = c."id" and op."kind" = \'email\'', 'where op."contact_id" = c."id"']],
  ["addr: the address on their linked enquiry", ['where oe."contact_id" = c."id"', 'where false and oe."contact_id" = c."id"']],
  ["addr: the guest's address on their linked enquiry", ['where og."contact_id" = c."id"', 'where false and og."contact_id" = c."id"']],
  ["addr: not one another live person's record holds", ['where rc."venue_id" = c."venue_id" and rc."id" <> c."id"', 'where false and rc."venue_id" = c."venue_id" and rc."id" <> c."id"']],
  ["addr: not one among another live person's addresses", ['where rp."venue_id" = c."venue_id" and rp."kind" = \'email\'', 'where false and rp."venue_id" = c."venue_id" and rp."kind" = \'email\'']],
  // their enquiries
  ["linked: enquiries linked to them", ['select e."id" from "enquiries" as e where e."contact_id" = c."id"', 'select e."id" from "enquiries" as e where false and e."contact_id" = c."id"']],
  ["linked: unlinked, by its address", ['(lower(u."email") = any(addr."list") or lower(u."guest_email") = any(addr."list"))', '(lower(u."guest_email") = any(addr."list"))']],
  ["linked: unlinked, by the guest's address", ['(lower(u."email") = any(addr."list") or lower(u."guest_email") = any(addr."list"))', '(lower(u."email") = any(addr."list"))']],
  ["linked: by address, only those linked to nobody", ['u."venue_id" = c."venue_id" and u."contact_id" is null', 'u."venue_id" = c."venue_id"']],
  ["linked: by address, only at their venue", ['u."venue_id" = c."venue_id" and u."contact_id" is null', 'u."contact_id" is null']],
  ["linked: a caller, by number", ['where n."venue_id" = c."venue_id" and n."contact_id" is null', 'where false and n."venue_id" = c."venue_id" and n."contact_id" is null']],
  ["linked: by number, only those linked to nobody", ['where n."venue_id" = c."venue_id" and n."contact_id" is null', 'where n."venue_id" = c."venue_id"']],
  // their deals
  ["deals: led by them", ['(o."primary_contact_id" = c."id" or o."source_enquiry_id" = any(linked."ids"))', '(o."source_enquiry_id" = any(linked."ids"))']],
  ["deals: made from their enquiries", ['(o."primary_contact_id" = c."id" or o."source_enquiry_id" = any(linked."ids"))', '(o."primary_contact_id" = c."id")']],
  ["deals: only at their venue", ['where o."venue_id" = c."venue_id" and (o."primary_contact_id"', 'where (o."primary_contact_id"']],
  ["deals: near when another live person leads it", ['(o."primary_contact_id" is not null and o."primary_contact_id" <> c."id" and exists (', '(false and o."primary_contact_id" is not null and o."primary_contact_id" <> c."id" and exists (']],
  // their accounts
  ["accounts: those they are the main contact of", ['where ca."venue_id" = c."venue_id" and ca."primary_contact_id" = c."id"', 'where false and ca."venue_id" = c."venue_id" and ca."primary_contact_id" = c."id"']],
  ["accounts: households they belong to", ['where m."contact_id" = c."id" and hh."kind" = \'household\'', 'where false and m."contact_id" = c."id" and hh."kind" = \'household\'']],
  ["accounts: a member only of households", ['where m."contact_id" = c."id" and hh."kind" = \'household\'', 'where m."contact_id" = c."id"']],
  // their proposals
  ["props: of their enquiries", ['(p."enquiry_id" = any(linked."ids") or p."opportunity_id" = any(deals."own" || deals."near"))', '(p."opportunity_id" = any(deals."own" || deals."near"))']],
  ["props: of their deals", ['(p."enquiry_id" = any(linked."ids") or p."opportunity_id" = any(deals."own" || deals."near"))', '(p."enquiry_id" = any(linked."ids") or p."opportunity_id" = any(deals."near"))']],
  ["props: of near deals", ['(p."enquiry_id" = any(linked."ids") or p."opportunity_id" = any(deals."own" || deals."near"))', '(p."enquiry_id" = any(linked."ids") or p."opportunity_id" = any(deals."own"))']],
  ["props: one on a near deal is not their own", ['filter (where p."opportunity_id" is null or p."opportunity_id" = any(deals."own"))', 'filter (where true)']],
  ["props: a near deal's layouts", ['and not (p."opportunity_id" = any(deals."own")) and p."configuration_id" is not null', 'and false and p."configuration_id" is not null']],
  // their layouts
  ["layouts: of their proposals", ['where op."id" = any(props."own")', 'where false and op."id" = any(props."own")']],
  ["layouts: of their enquiries", ['where oe2."id" = any(linked."ids")', 'where false and oe2."id" = any(linked."ids")']],
  ["layouts: not a near deal's", ['and not (ol."layout" = any(props."near_layouts"))', '']],
  // the events their records point at, or that were made for one
  ["links: an enquiry's", ['where le."id" = any(linked."ids") and le."event_id" is not null', 'where false and le."id" = any(linked."ids") and le."event_id" is not null']],
  ["links: a deal's", ['where lo."id" = any(deals."own" || deals."near") and lo."event_id" is not null', 'where false and lo."id" = any(deals."own" || deals."near") and lo."event_id" is not null']],
  ["links: a near deal's", ['where lo."id" = any(deals."own" || deals."near") and lo."event_id" is not null', 'where lo."id" = any(deals."own") and lo."event_id" is not null']],
  ["links: a proposal's", ['where lp."id" = any(props."all") and lp."event_id" is not null', 'where false and lp."id" = any(props."all") and lp."event_id" is not null']],
  ["links: a near proposal's", ['where lp."id" = any(props."all") and lp."event_id" is not null', 'where lp."id" = any(props."own") and lp."event_id" is not null']],
  ["links: made for an enquiry", ['enquiry: (id) => sql`${id} = any(linked."ids")`', 'enquiry: (id) => sql`false and ${id} = any(linked."ids")`'], "source"],
  ["links: made for a deal", ['opportunity: (id) => sql`${id} = any(deals."own" || deals."near")`', 'opportunity: (id) => sql`false and ${id} = any(deals."own" || deals."near")`'], "source"],
  ["links: made for a proposal", ['proposal: (id) => sql`${id} = any(props."all")`', 'proposal: (id) => sql`false and ${id} = any(props."all")`'], "source"],
  // a near deal's events
  ["deal_events: a near deal's own", ['where ne."opportunity_id" = any(deals."near") and not coalesce(ne."client_account_id" = any(accounts."ids"), false)', 'where false']],
  ["deal_events: but not their own account's", ['where ne."opportunity_id" = any(deals."near") and not coalesce(ne."client_account_id" = any(accounts."ids"), false)', 'where ne."opportunity_id" = any(deals."near")']],
  ["deal_events: laid out from a near deal's layout", ['where nl."configuration_id" = any(props."near_layouts")', 'where false']],
  ["deal_events: but not one laid out from theirs", [`except
        select oll."event_id" from "event_configuration_links" as oll where oll."configuration_id" = any(layouts."own")
      ) as "ids" offset 0
    ) as deal_events`, `except
        select oll."event_id" from "event_configuration_links" as oll where false
      ) as "ids" offset 0
    ) as deal_events`]],
  // events that are near
  ["near_events: those of near deals", ['select de."id" from unnest(deal_events."ids") as de("id")', 'select de."id" from unnest(deal_events."ids") as de("id") where false']],
  ["near_events: one another live person's record points at", ['where te."id" = any(links."ids") and ${tiedToAnotherPerson(', 'where false and te."id" = any(links."ids") and ${tiedToAnotherPerson('], "source"],
  ["near_events: but not their own deal's", ['and not coalesce(te."opportunity_id" = any(deals."own"), false)', '']],
  ["near_events: nor their own account's", ['and not coalesce(te."client_account_id" = any(accounts."ids"), false)', '']],
  ["near_events: nor one laid out from theirs", [`except
        select oll."event_id" from "event_configuration_links" as oll where oll."configuration_id" = any(layouts."own"))`, `except
        select oll."event_id" from "event_configuration_links" as oll where false)`]],
  // events that are theirs
  ["own_events: their deals'", ['(ev."opportunity_id" = any(deals."own") or ev."client_account_id" = any(accounts."ids"))', '(ev."client_account_id" = any(accounts."ids"))']],
  ["own_events: their accounts'", ['(ev."opportunity_id" = any(deals."own") or ev."client_account_id" = any(accounts."ids"))', '(ev."opportunity_id" = any(deals."own"))']],
  ["own_events: laid out from their layouts", ['where le."venue_id" = c."venue_id" and ecl."configuration_id" = any(layouts."own")', 'where false']],
  ["own_events: of their enquiries' bookings", ['where bk."enquiry_id" = any(linked."ids") and bk."event_id" is not null', 'where false and bk."enquiry_id" = any(linked."ids") and bk."event_id" is not null']],
  ["own_events: but not a near deal's", ['bk."event_id" is not null and not (bk."event_id" = any(deal_events."ids"))', 'bk."event_id" is not null']],
  ["own_events: those only pointed at", ['where not (lk."id" = any(near_events."ids"))', 'where false']],
  ["own_events: but not the near ones", ['where not (lk."id" = any(near_events."ids"))', 'where true']],
  // the last contact
  ["last: the person's own last contact, not the day the record was made", ['coalesce(c."last_contact_at", c."created_at"),\n          (select', 'c."created_at",\n          (select']],
  ["last: an enquiry", ['where e2."id" = any(linked."ids")', 'where false']],
  ["last: a deal", ['where o2."id" = any(deals."own" || deals."near")', 'where false']],
  ["last: a near deal", ['where o2."id" = any(deals."own" || deals."near")', 'where o2."id" = any(deals."own")']],
  ["last: a note on a deal", ['where a1."opportunity_id" = any(deals."own" || deals."near")', 'where false']],
  ["last: a call kept on them", ['where a2."contact_id" = c."id"', 'where false and a2."contact_id" = c."id"']],
  ["last: a call on an enquiry", ['where a3."enquiry_id" = any(linked."ids")', 'where false and a3."enquiry_id" = any(linked."ids")']],
  ["last: a call on an event", ['where a4."event_id" = any(own_events."ids" || near_events."ids")', 'where false and a4."event_id" = any(own_events."ids" || near_events."ids")']],
  ["last: a call on a near event", ['where a4."event_id" = any(own_events."ids" || near_events."ids")', 'where a4."event_id" = any(own_events."ids")']],
  ["last: a call on a booking of their enquiry", ['(b5."enquiry_id" = any(linked."ids") or b5."event_id" = any(own_events."ids" || near_events."ids"))', '(b5."event_id" = any(own_events."ids" || near_events."ids"))']],
  ["last: a call on a booking of an event", ['(b5."enquiry_id" = any(linked."ids") or b5."event_id" = any(own_events."ids" || near_events."ids"))', '(b5."enquiry_id" = any(linked."ids"))']],
  ["last: a call on an account", ['where a6."client_account_id" = any(accounts."ids")', 'where false and a6."client_account_id" = any(accounts."ids")']],
  ["last: a proposal", ['where p2."id" = any(props."all")', 'where false']],
  ["last: a proposal sent, not only written", ['greatest(p2."created_at", p2."updated_at", p2."sent_at")', 'greatest(p2."created_at", p2."updated_at")']],
  ["last: a comment on a proposal", ['where pc."proposal_id" = any(props."all")', 'where false']],
  ["last: a booking of their enquiry", ['where b2."enquiry_id" = any(linked."ids") or b2."event_id" = any(own_events."ids" || near_events."ids")', 'where b2."event_id" = any(own_events."ids" || near_events."ids")']],
  ["last: a booking of an event", ['where b2."enquiry_id" = any(linked."ids") or b2."event_id" = any(own_events."ids" || near_events."ids")', 'where b2."enquiry_id" = any(linked."ids")']],
  ["last: a booking of a near event", ['where b2."enquiry_id" = any(linked."ids") or b2."event_id" = any(own_events."ids" || near_events."ids")', 'where b2."enquiry_id" = any(linked."ids") or b2."event_id" = any(own_events."ids")']],
  // what keeps them
  ["kept: a live booking on an event of theirs", ['(kb."event_id" = any(own_events."ids")\n                or (', '((']],
  ["kept: a live booking of their enquiry", ['or (kb."enquiry_id" = any(linked."ids") and (kb."event_id" is null or not (kb."event_id" = any(deal_events."ids")))))', ')']],
  ["kept: but not in a near deal's event", ['or (kb."enquiry_id" = any(linked."ids") and (kb."event_id" is null or not (kb."event_id" = any(deal_events."ids")))))', 'or kb."enquiry_id" = any(linked."ids"))']],
  ["kept: a contract", ['where cv."proposal_id" = any(props."own")', 'where false']],
  ["kept: a deposit on a proposal", ['where dr."proposal_id" = any(props."own") or dr."event_id" = any(own_events."ids")', 'where dr."event_id" = any(own_events."ids")']],
  ["kept: a deposit on an event", ['where dr."proposal_id" = any(props."own") or dr."event_id" = any(own_events."ids")', 'where dr."proposal_id" = any(props."own")']],
  // whether an enquiry is left to remove
  ["its_proposals: the enquiry's", ['(sp."enquiry_id" = se."id"\n                  or sp."opportunity_id" in', '(sp."opportunity_id" in']],
  ["its_proposals: its deals'", ['where sd."source_enquiry_id" = se."id" and sd."venue_id" = c."venue_id"', 'where false']],
  ["its_proposals: but not a near deal's", ['and not coalesce(sp."opportunity_id" = any(deals."near"), false)', '']],
  ["its_events: of its bookings", ['where sb0."enquiry_id" = se."id"', 'where false and sb0."enquiry_id" = se."id"']],
  ["its_events: but not a near deal's", ['sb0."event_id" is not null and not (sb0."event_id" = any(deal_events."ids"))', 'sb0."event_id" is not null']],
  ["its_events: laid out from its proposals' layouts", ['where spl."id" = any(its_proposals."ids")', 'where false']],
  ["its_events: laid out from its own layout", ['where sel."id" = se."id"', 'where false']],
  ["its_events: laid out, but not a near deal's", ['and not (sl."event_id" = any(deal_events."ids")) and sl."configuration_id" in', 'and sl."configuration_id" in']],
  ["its_events: of its deals", ['where sd2."source_enquiry_id" = se."id"', 'where false']],
  ["its_events: the one it points at", ['where sq."id" = se."id"', 'where false']],
  ["its_events: the one its deal points at", ['where so."source_enquiry_id" = se."id"', 'where false and so."source_enquiry_id" = se."id"']],
  ["its_events: the one its proposal points at", ['where spe."venue_id" = c."venue_id"\n                  and (spe."enquiry_id"', 'where false and spe."venue_id" = c."venue_id"\n                  and (spe."enquiry_id"']],
  ["its_events: made for it", ['enquiry: (id) => sql`${id} = se."id"`', 'enquiry: (id) => sql`false and ${id} = se."id"`'], "source"],
  ["its_events: made for its deal", ['opportunity: (id) => sql`${id} in (select sd4."id"', 'opportunity: (id) => sql`false and ${id} in (select sd4."id"'], "source"],
  ["its_events: made for its proposal", ['proposal: (id) => sql`${id} in (select sp4."id"', 'proposal: (id) => sql`false and ${id} in (select sp4."id"'], "source"],
  ["its_events: pointed at, but not a near deal's", ['nde."id" = lk."id" and nde."opportunity_id" = any(deals."near")', 'false']],
  ["its_events: pointed at, but not of a near layout", ['where ndl."event_id" = lk."id" and ndl."configuration_id" = any(props."near_layouts")', 'where false']],
  ["its_events: pointed at, but not another person's too", ['and not ${tiedToAnotherPerson(sql`lk."id"`, sql`array[c."id"]`)}', ''], "source"],
  ["spare: no live booking of its own", ['where sb."enquiry_id" = se."id" and ${liveBooking("sb")}', 'where false and sb."enquiry_id" = se."id" and ${liveBooking("sb")}'], "source"],
  ["spare: but one in a near deal's event does not count", ['and (sb."event_id" is null or not (sb."event_id" = any(deal_events."ids")))', '']],
  ["spare: no live booking on its events", ['where sb1."event_id" = any(its_events."ids")', 'where false and sb1."event_id" = any(its_events."ids")']],
  ["spare: no contract", ['where scv."proposal_id" = any(its_proposals."ids")', 'where false']],
  ["spare: no deposit on its proposals", ['where sdr."proposal_id" = any(its_proposals."ids") or sdr."event_id" = any(its_events."ids")', 'where sdr."event_id" = any(its_events."ids")']],
  ["spare: no deposit on its events", ['where sdr."proposal_id" = any(its_proposals."ids") or sdr."event_id" = any(its_events."ids")', 'where sdr."proposal_id" = any(its_proposals."ids")']],
  // who is asked about, and in what order
  ["who: not an erased person", ['where c."erased_at" is null and c."merged_into_id" is null', 'where c."merged_into_id" is null']],
  ["who: not one merged into another", ['where c."erased_at" is null and c."merged_into_id" is null', 'where c."erased_at" is null']],
  ["order: the oldest first", ['order by coalesce(c."last_contact_at", c."created_at"), c."id"', 'order by c."id"']],
  ["order: ties by id", ['order by coalesce(c."last_contact_at", c."created_at"), c."id"', 'order by coalesce(c."last_contact_at", c."created_at"), c."id" desc']],
];
/** The source of the service with one arm taken out. Throws when what should stand there does not, or stands there twice. */
export function without(source, [name, [find, put]]) {
  const from = source.indexOf("function lapsedPeople("), to = source.indexOf("\n/** A person whose own record is older than the cutoff"); if (from < 0 || to < 0) throw new Error("no lapsedPeople");
  const body = source.slice(from, to); const n = body.split(find).length - 1; if (n !== 1) throw new Error(`"${name}": stands there ${n} times`);
  const changed = body.replace(find, () => put); if (changed === body) throw new Error(`"${name}": nothing changed`); return source.slice(0, from) + changed + source.slice(to);
}
