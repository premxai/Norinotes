import { expect, it } from "vitest";
import type { JobSpec } from "@norinote/shared";
import { profileOf } from "./test-helpers.js";
import { workModeExclusion } from "./work-mode.js";

type Case = {
  text: string;
  feed?: boolean;
  mode?: JobSpec["location"]["remote"];
  title?: string;
  location?: string;
  ats?: string;
  accepts: "only" | "no" | "neither";
};
const sensing = "Remote Sensing Engineer";
const cases: Case[] = [
  { text: "You must work onsite during candidate interviews.", accepts: "neither" },
  { text: "You must be onsite during candidate interviews.", accepts: "neither" },
  { text: "You must be onsite for your final interview.", accepts: "only" },
  { text: "We not only require employees to work onsite.", accepts: "neither" },
  { text: "We do not require relocation for employees working onsite three days a week.", accepts: "neither" },
  { text: "We don't require relocation with three days onsite.", accepts: "neither" },
  { text: "You may work onsite weekly or work remotely.", accepts: "only" },
  { text: "We never require employees to work onsite three days a week.", accepts: "only" },
  { text: "We don't require employees to work onsite.", accepts: "only" },
  { text: "We do not expect staff to work onsite weekly.", accepts: "only" },
  { text: "We require candidates to be onsite for the final interview.", accepts: "only" },
  { text: "You must be in person during the hiring process.", accepts: "only" },
  { text: "You must be onsite for the interview but must work onsite weekly.", accepts: "neither" },
  { text: "This role requires employees to be onsite three days a week.", accepts: "neither" },
  { text: "We expect all staff to be in the office.", accepts: "neither" },
  { text: "The role requires interviews to be onsite weekly.", accepts: "only" },
  { text: "3 days onsite - 2 days remote.", accepts: "neither" },
  { text: "3 days onsite | 2 days remote.", accepts: "neither" },
  { text: "3 days onsite (Monday through Wednesday).", accepts: "neither" },
  { text: "3 days onsite / remote the rest of the week.", accepts: "neither" },
  { text: "Interviews take place onsite (weekly).", accepts: "only" },
  { text: "Interviews are onsite weekly.", accepts: "only" },
  { text: "Customers are onsite three days a week.", accepts: "only" },
  { text: "Employees are onsite three days a week.", accepts: "neither" },
  { text: "Weekly in-person/virtual interviews.", accepts: "only" },
  { text: "Weekly onsite / remote training.", accepts: "only" },
  { text: "Weekly in-person + virtual events.", accepts: "only" },
  { text: "Work schedule: 3 days onsite/2 days remote.", accepts: "neither" },
  { text: "Three days onsite / two days remote.", accepts: "neither" },
  { text: "Schedule (3 days onsite + 2 days remote).", accepts: "neither" },
  { text: "Two days remote — three days onsite.", accepts: "neither" },
  { text: "Weekly onsite interviews / group sessions.", accepts: "only" },
  { text: "We hold weekly onsite interviews.", accepts: "only" },
  { text: "We hold weekly in-person events.", accepts: "only" },
  { text: "You will support weekly onsite training.", accepts: "only" },
  { text: "Schedule: three days onsite in Chicago.", accepts: "neither" },
  { text: "You must work onsite three days a week.", accepts: "neither" },
  { text: "You may work two days a week in the office.", accepts: "only" },
  { text: "You must work two days a week in the office.", accepts: "neither" },
  { text: "Work two days a week in our Austin office or work onsite in Boston.", accepts: "neither" },
  { text: "You may work in the office two days a week.", accepts: "only" },
  { text: "You may work remotely or work two days a week in the office.", accepts: "only" },
  { text: "You may work remotely with two days per week in the office.", accepts: "neither" },
  { text: "You can work from home provided you are onsite twice a week.", accepts: "neither" },
  { text: "You can work from home or come to the office twice a week.", accepts: "only" },
  { text: "Office attendance two days a week is optional.", accepts: "only" },
  { text: "Office attendance two days a week is mandatory.", accepts: "neither" },
  { text: "You may work onsite twice a week.", accepts: "only" },
  { text: "You may work from home, but you must work onsite twice a week.", accepts: "neither" },
  { text: "You must report to our Austin, Texas office.", accepts: "neither" },
  { text: "You must report to our Raleigh, North Carolina office.", accepts: "neither" },
  { text: "Requirements:\n- Must work onsite", accepts: "neither" },
  { text: "• Must work from our office.", accepts: "neither" },
  { text: "1) Must collaborate with onsite colleagues.", accepts: "only" },
  { text: "Interviews will be in person.", accepts: "only" },
  { text: "Our customers will be onsite.", accepts: "only" },
  { text: "Employees will be onsite.", accepts: "neither" },
  { text: "Interviews will be virtual but you must work onsite.", accepts: "neither" },
  { text: "Relocation is optional, office attendance is mandatory.", accepts: "neither" },
  { text: "You will not be required to work onsite.", accepts: "only" },
  { text: "Relocation is not required and you must work in our office.", accepts: "neither" },
  { text: "Office visits are not mandatory.", accepts: "only" },
  { text: "This hybrid role requires onsite collaboration three days a week.", accepts: "neither" },
  { text: "This fully remote position involves collaboration with onsite teams.", feed: false, accepts: "neither" },
  { text: "This hybrid cloud position involves collaboration with onsite teams.", accepts: "only" },
  { text: "This job is hybrid in Boston.", accepts: "neither" },
  { text: "You must attend our London office.", accepts: "neither" },
  { text: "You must work onsite.", accepts: "neither" },
  { text: "The position is remote within the US.", feed: false, accepts: "neither" },
  { text: "We provide remote support.", feed: false, title: "Remote Sensing Analyst", accepts: "no" },
  { text: "Our team is distributed.", title: sensing, location: "Seattle, WA", accepts: "neither" },
  { text: "You must report to our Boston office.", accepts: "neither" },
  { text: "You must work with onsite engineers.", accepts: "only" },
  { text: "You will be in an office equipment sales team.", accepts: "only" },
  { text: "No work mode stated", accepts: "only" },
  { text: "No work mode stated", feed: false, accepts: "no" },
  { text: "This position is fully remote.", feed: false, accepts: "neither" },
  { text: "This position is fully remote.", mode: "hybrid", accepts: "neither" },
  { text: "Location: Hybrid", accepts: "neither" },
  { text: "Location: Remote", mode: "onsite", accepts: "neither" },
  { text: "This position is based on-site in Boston.", accepts: "neither" },
  { text: "This is not a remote position.", accepts: "neither" },
  { text: "Remote work is not available for this position.", accepts: "neither" },
  { text: "Remote work is not permitted outside the US.", accepts: "only" },
  { text: "You must be in the office three days per week.", accepts: "neither" },
  { text: "You must work from our New York, NY office.", accepts: "neither" },
  { text: "In-office attendance is required.", accepts: "neither" },
  { text: "Must reside in the U.S. Office visits are welcome.", accepts: "only" },
  { text: "No travel outside the U.S. Office visits are mandatory.", accepts: "neither" },
  { text: "Office attendance is optional.", accepts: "only" },
  { text: "You are not required to work onsite.", accepts: "only" },
  { text: "No office visits required, but you must be onsite every Monday.", accepts: "neither" },
  { text: "Must have a home office and reliable internet.", accepts: "only" },
  { text: "Proficiency in Microsoft Office is required.", accepts: "only" },
  { text: "You must support onsite teams and hybrid cloud infrastructure.", accepts: "only" },
  { text: "An in-person interview is required.", accepts: "only" },
  { text: "You will work with remote teams.", feed: false, accepts: "no" },
  { text: "We sell remote access software.", feed: false, accepts: "no" },
  { text: "Work with satellite data.", title: sensing, mode: "remote", feed: false, accepts: "no" },
  { text: "This is not a remote position.", title: sensing, mode: "onsite", feed: false, accepts: "no" },
  { text: "Work with satellite data.", title: sensing, ats: "ashby", accepts: "only" },
  { text: "Work with satellite data.", title: sensing, location: "Remote - US", accepts: "only" },
  { text: "This role is fully remote.", title: sensing, accepts: "only" },
];

it.each(cases)("workplace evidence: $text ($accepts)", ({ text, title = "Engineer", feed = true, mode = "unknown", location = "Boston, MA", ats = "greenhouse", accepts }) => {
  const profile = profileOf({ lanes: [{ id: "local", name: "local", enabled: true, remote: true, titles: [], locations: ["Boston, MA"], minFit: 0 }] });
  for (const remotePreference of ["only", "no", undefined] as const) {
    const reason = workModeExclusion({ ...profile, remotePreference }, { title, remote: feed, location }, mode, { ats, text });
    expect(!reason, String(remotePreference)).toBe(remotePreference === undefined || accepts === remotePreference);
  }
});
