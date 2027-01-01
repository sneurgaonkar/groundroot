import { defineErrors } from "../../core/errors.ts";

export const SHEET_ERRORS = defineErrors({
  google_api_off_sheets: { status: 409, what: "Google Sheets isn't turned on for programs in your Google Cloud project.", next: "In Google Cloud, open the project that the key belongs to, then the API Library. Enable the Google Sheets API, wait five minutes, and try again." },
  sheet_not_shared: { status: 409, what: "This Google Sheet isn't shared with the service account.", next: "In the sheet, press Share, add the service account's email address as a Viewer, and try again." },
  sheet_not_found: { status: 409, what: "There is no Google Sheet at this address any more.", next: "Check that it wasn't deleted. If you use another one now, open Manage here and press Change the sheet." },
  sheet_is_excel: { status: 409, what: "That is an Excel file in Google Drive, and not a Google Sheet.", next: "Open it in Google Sheets, pick File, then Save as Google Sheets. Share the new sheet with the service account, and use its address here." },
  sheet_address: { status: 400, what: "That isn't the address of a Google Sheet.", next: "Open the sheet in your browser and copy the whole address. It starts with https://docs.google.com/spreadsheets/d/." },
  sheet_tab_gone: { status: 409, what: "The tab we read isn't in the Google Sheet any more. It may have a new name.", next: "Give it its old name back, or open Manage here, press Change the sheet, and pick the tab." },
  sheet_column_gone: { status: 409, what: "A column we read isn't in the Google Sheet any more. It may have a new name.", next: "Give it its old name back, or open Manage here, press Change the sheet, and check the columns." },
  sheet_empty: { status: 409, what: "The tab in the Google Sheet has no rows below its column names, so nothing was changed here.", next: "Check that the right tab is picked and that the rows are still in it. What came in before is still here." },
  sheet_no_headings: { status: 409, what: "We couldn't find a row with column names in that tab.", next: "Add a first row that names each column, such as Date or Email, and try again." },
  sheet_too_large: { status: 409, what: "The tab holds more than we can read at once: 100,000 rows, 1,000 columns or about 10 MB of text.", next: "Move older rows or columns you don't need to another tab, and try again. Rows that came in before stay here." },
  sheet_match: { status: 400, what: "The columns aren't matched yet.", next: "Pick a column for each marked line, then save again." },
  sheet_unclear: { status: 409, what: "Some dates or numbers in the Google Sheet can be read in two ways, so nothing was changed here.", next: "To see which ones, open Manage here, press Change the sheet, and save it once more. The note at each marked column says what to change." },
  sheet_nothing_usable: { status: 409, what: "None of the rows in the Google Sheet could be used, so nothing was changed here.", next: "To see what was wrong, open Manage here, press Change the sheet, and check the columns." },
});
