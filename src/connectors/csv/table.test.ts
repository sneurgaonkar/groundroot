import { expect, test } from "vitest";
import { AppError } from "../../core/errors.ts";
import { TOOLS } from "../tools.ts";
import { streamOf } from "./fixture.ts";
import { guessMatch, knownHeadings, readTable, type Row } from "./table.ts";
import { readText } from "./text.ts";

const upload = (kind: "hubspot" | "ad_spend" | "google_analytics" | "search_console", object: string) => TOOLS[kind].uploads.find((one) => one.object === object)!;
const contacts = upload("hubspot", "contacts");
const ads = upload("ad_spend", "days");

async function read(content: string | Uint8Array | ReadableStream<Uint8Array>, known = contacts, maxBytes?: number) {
  let columns: string[] = [];
  const rows: Row[] = [];
  const body = content instanceof ReadableStream ? content : streamOf(content);
  for await (const part of readTable(readText(body, maxBytes), knownHeadings(known))) {
    if ("columns" in part) columns = part.columns;
    else rows.push(...part.rows);
  }
  return { columns, rows, cells: rows.map((row) => row.cells) };
}
const codeOf = (work: Promise<unknown>) => work.then(() => "accepted", (error: unknown) => (error instanceof AppError ? error.code : String(error)));
const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...new TextEncoder().encode(part)] : part)));
function utf16(text: string, littleEndian: boolean) {
  const view = new DataView(new ArrayBuffer(text.length * 2 + 2));
  [...`\ufeff${text}`].forEach((letter, i) => view.setUint16(i * 2, letter.charCodeAt(0), littleEndian));
  return new Uint8Array(view.buffer);
}

const PLAIN = "Record ID,First Name\n1,Zoë\n2,Ana\n";
const EXPECTED = { columns: ["Record ID", "First Name"], cells: [["1", "Zoë"], ["2", "Ana"]] };

test.each([
  ["UTF-8", bytes(PLAIN)],
  ["UTF-8 with a BOM", bytes([0xef, 0xbb, 0xbf], PLAIN)],
  ["UTF-16 little endian", utf16(PLAIN, true)],
  ["UTF-16 big endian", utf16(PLAIN, false)],
  ["Windows-1252", bytes("Record ID,First Name\n1,Zo", [0xeb], "\n2,Ana\n")],
  ["semicolons", PLAIN.replaceAll(",", ";")],
  ["tabs", PLAIN.replaceAll(",", "\t")],
  ["CRLF", PLAIN.replaceAll("\n", "\r\n")],
  ["old Mac line breaks", PLAIN.replaceAll("\n", "\r")],
  ["no line break at the end", PLAIN.trimEnd()],
  ["empty lines at the end", `${PLAIN}\n\n,\n`],
  ["a sep= line", `sep=;\r\n${PLAIN.replaceAll(",", ";").replaceAll("\n", "\r\n")}`],
])("reads %s", async (_name, content) => expect(await read(content)).toMatchObject(EXPECTED));

test("the euro sign and curly quotes of Windows-1252 come out right", async () => {
  expect((await read(bytes("Record ID,Name\n1,", [0x80, 0x93], "a", [0x94], "\n"))).cells).toEqual([["1", "€“a”"]]);
});

test("quoted line breaks, commas and quotes stay inside the cell", async () => {
  const { cells } = await read('Record ID,Name\r\n1,"Ana ""A"" Bell,\r\nJr"\r\n2,x\r\n');
  expect(cells).toEqual([["1", 'Ana "A" Bell,\nJr'], ["2", "x"]]);
});

test("the same rows come out wherever the network cuts the file", async () => {
  const content = bytes('Record ID,Name\r\n1,"Zoë ""Z"" Å,\r\nJr"\r\n2,"x"\r\n3,€ 😀\r\n');
  const whole = await read(content);
  for (let cut = 1; cut < content.length; cut++) {
    const body = new ReadableStream<Uint8Array>({ start(out) { out.enqueue(content.slice(0, cut)); out.enqueue(content.slice(cut)); out.close(); } });
    expect((await read(body)).rows).toEqual(whole.rows);
  }
});

test("rows and letters survive the borders between the pieces we read", async () => {
  // Rows of changing length with é, quotes and line breaks, over several pieces of 256 KB
  const lines = Array.from({ length: 30_000 }, (_, i) => `${i},"é ""${"ab".repeat(i % 23)}"",\r\n${i}"`);
  const { rows } = await read(`Record ID,Name\r\n${lines.join("\r\n")}`);
  expect(rows).toHaveLength(30_000);
  expect(rows.every(({ cells, fault }, i) => !fault && cells[0] === String(i) && cells[1] === `é "${"ab".repeat(i % 23)}",\n${i}`)).toBe(true);
});

test("repeated and empty headings each get their own name", async () => {
  expect((await read("Record ID,Email,Email,,Email (2)\n1,a,b,c,d")).columns).toEqual(["Record ID", "Email", "Email (2)", "Column 4", "Email (2) (2)"]);
});

test("a short row is filled up, and one with too many cells is marked", async () => {
  const { rows } = await read("Record ID,Name,Email\n1\n2,x,,,\n3,Bell, Ana,a@quillmere.example\n");
  expect(rows).toEqual([{ n: 2, cells: ["1", "", ""] }, { n: 3, cells: ["2", "x", ""] }, { n: 4, cells: [], fault: "extra" }]);
});

test("row numbers are the ones a spreadsheet shows", async () => {
  expect((await read('Record ID,Name\n\n1,"a\nb"\n2,c\n')).rows.map(({ n }) => n)).toEqual([3, 4]);
});

test("a stray quotation mark marks the row it is in", async () => {
  expect((await read('Record ID,Name\n1,"a" b",\n2,"c" d"\n3,e\n')).rows.at(-1)).toMatchObject({ n: 4, cells: ["3", "e"] });
  expect((await read('Record ID,Name\n1,"a" b"\n2,c\n')).rows).toEqual([{ n: 2, cells: [], fault: "quotes" }, { n: 3, cells: ["2", "c"] }]);
});

test("lines about the report above the headings are skipped", async () => {
  const google = "Campaign report\n\"March 1, 2027 - March 2, 2027\"\nDay,Campaign,Cost\n2027-03-01,Spring,\"1,204.50\"\nTotal: Campaigns, --,1204.50\n";
  expect(await read(google, ads)).toMatchObject({ columns: ["Day", "Campaign", "Cost"], rows: [{ n: 4, cells: ["2027-03-01", "Spring", "1,204.50"] }, { n: 5, total: true }] });
  const linkedin = utf16("Report Start\t3/1/2027\nReport End\t3/2/2027\n\nStart Date (in UTC)\tCampaign Name\tTotal Spent\tClicks\n3/1/2027\tSpring\t18.40\t3\n", true);
  expect(await read(linkedin, ads)).toMatchObject({ columns: ["Start Date (in UTC)", "Campaign Name", "Total Spent", "Clicks"], rows: [{ n: 5 }] });
});

test("Google Analytics notes are skipped, and only its first table is read", async () => {
  const file = "# ----------\n# Free form\n# 20270301-20270302\n# ----------\n\nDate,Session default channel group,Sessions\n20270301,Direct,4\n# ----------\n# Other\nCountry,Users\nUS,3\n";
  const { columns, rows } = await read(file, upload("google_analytics", "days"));
  expect(columns).toEqual(["Date", "Session default channel group", "Sessions"]);
  expect(rows).toEqual([{ n: 7, cells: ["20270301", "Direct", "4"] }, { n: 8, cells: [], fault: "second_table" }]);
});

test("without such notes at the top, a row that starts with # is a normal row", async () => {
  expect((await read("Campaign,Day,Spend\n#1,2027-03-01,4\n#,2027-03-01,4\n", ads)).cells.map(([first]) => first)).toEqual(["#1", "#"]);
});

test.each([
  ["a zip or Excel workbook", bytes([0x50, 0x4b, 3, 4, 0, 0]), "upload_zip"],
  ["an old Excel workbook", bytes([0xd0, 0xcf, 0x11, 0xe0, 0]), "upload_zip"],
  ["a PDF", bytes("%PDF-1.7\n"), "upload_pdf"],
  ["a web page", "\n<!doctype html><table>", "upload_not_table"],
  ["data for programs", '{"a": 1}', "upload_not_table"],
  ["a picture", bytes([0x89], "PNG\r\n", [0x1a, 0x0a, 0, 0, 0, 13]), "upload_not_table"],
  ["nothing", "", "upload_empty"],
  ["only spaces", " \r\n \n", "upload_empty"],
  ["no headings", "1,ana@quillmere.example\n2,bo@quillmere.example\n", "upload_no_headings"],
  ["plain prose", "Hello there\nThis is a letter\n", "upload_no_headings"],
  ["only headings", "Record ID,Email\n\n", "upload_no_rows"],
  ["a quote that never closes", 'Record ID,Email\n1,"a\n2,b\n', "upload_broken_quotes"],
  ["a mix of UTF-8 and Windows-1252", bytes("Record ID,Name\n1,Zoë\n2,Zo", [0xeb], "\n"), "upload_text_broken"],
  ["broken UTF-16", bytes([0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x41, 0x00]), "upload_text_broken"],
  ["too many columns", `Record ID,Email${",a".repeat(999)}\n1,b\n`, "upload_too_many_columns"],
  ["too many rows", `Record ID,Email\n${"1,b\n".repeat(100_001)}`, "upload_too_many_rows"],
])("refuses %s", async (_name, content, code) => expect(await codeOf(read(content))).toBe(code));

test("the limits themselves still fit", async () => {
  expect((await read(`Record ID,Email${",a".repeat(998)}\n1,b\n`)).columns).toHaveLength(1000);
  expect((await read(`Record ID,Email\n${"1,b\n".repeat(100_000)}`)).rows).toHaveLength(100_000);
});

test("a file over the size limit is refused before it is read to the end", async () => {
  expect(await codeOf(read("Record ID,Email\n1,b\n", contacts, 20))).toBe("accepted");
  expect(await codeOf(read("Record ID,Email\n1,b\n", contacts, 19))).toBe("upload_too_large");
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({ pull(out) { sent++; out.enqueue(bytes(sent === 1 ? "Record ID,Email\n" : "1,b\n".repeat(1000))); } });
  expect(await codeOf(read(endless, contacts, 100_000))).toBe("upload_too_large");
  expect(sent).toBeLessThan(40);
});

test("an unclosed quote stops the reading early and never fills the memory", async () => {
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({ pull(out) { sent += 4000; out.enqueue(bytes(sent === 4000 ? 'Record ID,Email\n1,b\n2,"' : "x,y\n".repeat(1000))); } });
  expect(await codeOf(read(endless))).toBe("upload_broken_quotes");
  expect(sent).toBeLessThan(2_000_000);
});

test("HubSpot's own headings match without any help", () => {
  const cases = {
    companies: [["Record ID", "Company name", "Company Domain Name", "Number of Employees", "Industry", "Create Date"], { externalId: "Record ID", name: "Company name", domain: "Company Domain Name", employees: "Number of Employees", segment: "Industry" }],
    contacts: [["Record ID", "First Name", "Last Name", "Email", "Record source", "Original Traffic Source", "Became a Sales Qualified Lead Date", "Create Date", "Associated Company", "Associated Company IDs", "Associated Company IDs (Primary)"], {
      externalId: "Record ID", firstName: "First Name", lastName: "Last Name", email: "Email", createdByImport: "Record source", source: "Original Traffic Source", qualifiedAt: "Became a Sales Qualified Lead Date", createdAt: "Create Date", companyExternalId: "Associated Company IDs (Primary)" }],
    deals: [["Record ID", "Deal Name", "Deal Stage", "Close Date", "Deal owner", "Amount", "Currency", "Is Closed Won", "Is Deal Closed?", "Create Date", "Associated Company IDs"], {
      externalId: "Record ID", name: "Deal Name", stage: "Deal Stage", closeDate: "Close Date", ownerRef: "Deal owner", amount: "Amount", currency: "Currency", isWon: "Is Closed Won", isClosed: "Is Deal Closed?", createdAt: "Create Date", companyExternalId: "Associated Company IDs" }],
  } as const;
  for (const [object, [columns, match]] of Object.entries(cases)) expect(guessMatch(upload("hubspot", object), columns)).toEqual(match);
});

test("the match from last time wins, as long as its column is still there", () => {
  const columns = ["Record ID", " CREATE  date", "Signup", "Lead"];
  expect(guessMatch(contacts, columns, { createdAt: "Signup", email: "Gone" })).toEqual({ externalId: "Record ID", createdAt: "Signup" });
  expect(guessMatch(contacts, columns)).toEqual({ externalId: "Record ID", createdAt: " CREATE  date" });
});
