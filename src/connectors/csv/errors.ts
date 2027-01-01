import { defineErrors } from "../../core/errors.ts";

const AS_CSV = "In Excel or Google Sheets, open it and save it as CSV (in Excel: File, Save As, CSV UTF-8). Then upload that file.";

export const UPLOAD_ERRORS = defineErrors({
  upload_empty: { status: 400, what: "That file is empty.", next: "Check that you picked the right file, or export it again." },
  upload_not_table: { status: 400, what: "That file isn't a CSV file, even if its name says so.", next: AS_CSV },
  upload_zip: { status: 400, what: "That's a zipped file or an Excel workbook, not a CSV file.", next: `If it's a zip, open it and upload the .csv file inside. If it's a workbook: ${AS_CSV}` },
  upload_pdf: { status: 400, what: "That's a PDF, and Groundroot can't read a table from one.", next: "Export the same report as CSV from the tool it came from, then upload that file." },
  upload_text_broken: { status: 400, what: "Some letters in that file are damaged, because it mixes two ways of saving text.", next: AS_CSV },
  upload_no_headings: { status: 400, what: "We couldn't find a row with column names in that file.", next: "Add a first row that names each column, such as Date or Email, and upload it again." },
  upload_no_rows: { status: 400, what: "That file has column names but no rows below them.", next: "Export it again with a longer date range or fewer filters." },
  upload_broken_quotes: { status: 400, what: "A quotation mark in that file is opened and never closed, so we can't tell where a row ends.", next: "Export the file again. If you edited it by hand, look for a lone \" and remove it." },
  upload_too_large: { status: 413, what: "That file is larger than 90 MB.", next: "Export fewer columns, or split it into parts by date and import one after the other." },
  upload_too_many_rows: { status: 413, what: "That file has more than 100,000 rows.", next: "Split it into parts by date, and import one after the other. Nothing from an earlier part is lost." },
  upload_too_many_columns: { status: 413, what: "That file has more than 1,000 columns.", next: "Export only the columns you need, and upload it again." },
  upload_wrong_kind: { status: 400, what: "This tool doesn't take that kind of file.", next: "Reload the page and pick one of the files it lists." },
  upload_gone: { status: 404, what: "That uploaded file isn't stored any more.", next: "Upload it again, then import it." },
  upload_again: { status: 409, what: "Someone was forgotten under Your data while your file was being read, so we stopped.", next: "Do the same step again. It takes that person out." },
  export_upload_replaced: { status: 409, what: "An uploaded file was replaced by a newer one while the export was being made.", next: "Start the export again." },
  upload_match: { status: 400, what: "The columns aren't matched yet.", next: "Pick a column for each marked line, then import again." },
  upload_unclear: { status: 400, what: "Some dates or numbers in that file can be read in two ways, so nothing was imported.", next: "Follow the note at each marked column, then upload the file again." },
  upload_nothing_usable: { status: 400, what: "None of the rows in that file could be used, so nothing was imported.", next: "Check that each column is matched to the right one. The marked line says what was wrong first." },
  upload_sync_running: { status: 409, what: "Your file is ready, but a sync for this tool is still running.", next: "Wait until it has finished, then press Import again." },
  upload_action_refused: { status: 403, what: "Groundroot doesn't read that from a file.", next: "Reload the page. If it keeps happening, report it." },
});
