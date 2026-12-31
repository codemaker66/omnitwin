import { ProposalEmail, type ProposalEmailData } from "../src/services/proposal-email.js";

const sampleData: ProposalEmailData = {
  venueName: "Trades Hall Glasgow",
  clientName: "Fiona Baird",
  title: "The Baird wedding",
  message: [
    "Thank you for coming to see us on Tuesday.",
    "Here is what we talked about: the Grand Hall for the meal and the Saloon for drinks.",
    "With best wishes,\nMoira Wallace",
  ].join("\n\n"),
  eventDate: "2027-06-12",
  guestCount: 80,
  updated: false,
  link: "https://pages.example.test/proposal-share/mail-sample-only",
};

export default function Preview() {
  return <ProposalEmail {...sampleData} />;
}
