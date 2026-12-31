import { SupplierPassEmail, type SupplierPassEmailData } from "../src/services/supplier-pass-email.js";

const sampleData: SupplierPassEmailData = {
  venueName: "Trades Hall Glasgow",
  day: "Saturday 12 June",
  rooms: "Grand Hall and Saloon",
  arrivals: [{ title: "Arrival", window: "Sat 12 Jun, 14:00, the side door" }],
  address: "85 Glassford Street, Glasgow G1 1UH",
  contact: { name: "Moira Wallace", phone: "0141 496 0100" },
  until: "Sat 19 Jun",
  addressedTo: "Rowan Kerr",
  earlier: { sentAt: "2027-05-21T10:00:00.000Z" },
  link: "https://pages.example.test/supplier-share/mail-sample-only",
};

export default function Preview() {
  return <SupplierPassEmail {...sampleData} />;
}
