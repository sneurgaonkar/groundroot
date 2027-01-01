import { defineErrors } from "../core/errors.ts";

defineErrors({
  calls_no_consent: { status: 409, what: "No transcript can come in yet, because nobody has confirmed that everyone on your calls is told and agrees.", next: "An owner can confirm it in Settings, under Calls. Then try again." },
  call_file_kind: { status: 400, what: "That isn't a kind of file we can read.", next: "Save the transcript as .txt, .vtt, .srt, .sbv or .docx, then choose that file." },
  call_file_unreadable: { status: 400, what: "We couldn't read this file. It may be damaged, or it isn't what its name says.", next: "Download the transcript again from your recorder, or save it as a .txt file, then try again." },
  call_file_macros: { status: 400, what: "This Word file holds macros, which are small programs. We don't open those.", next: "In Word, save it as a normal .docx or a .txt file, then try again." },
  call_file_large: { status: 413, what: "This transcript is too long for one call.", next: "Check that it holds one call only. If it does, split it into two files." },
  call_no_speakers: { status: 400, what: "We can't see who is speaking in this file.", next: "Each part needs the speaker's name, such as “Maya Ortiz: Good morning”. Many recorders have a download with speaker names." },
  call_speakers_changed: { status: 409, what: "The speakers you picked aren't in this file.", next: "Choose the file again and pick the customers once more." },
  call_day_future: { status: 400, what: "That day hasn't come yet.", next: "Pick the day on which the call took place." },
  call_too_old: { status: 409, what: "This call is older than the time you keep transcripts, so it would be deleted tonight.", next: "Check the day. An owner can also keep transcripts longer, in Settings." },
  call_forgotten: { status: 409, what: "Nothing in this file may be kept, because everyone who speaks in it asked to be forgotten.", next: "There is nothing to do. Choose the transcript of another call." },
  call_changed: { status: 409, what: "This was changed a moment ago, perhaps by someone else.", next: "Reload the page, look at how it is now, and try again." },
  call_choice_gone: { status: 409, what: "That company or deal isn't there any more.", next: "Pick another one." },
  call_no_words: { status: 409, what: "There is no transcript for this call, so there's nothing to write up.", next: "Write the note yourself, or upload the transcript if you have it." },
  call_too_long: { status: 409, what: "This call is too long to write up in one go.", next: "Read the transcript below and write the note yourself. The quotes and promises from it are still picked out." },
  calls_deleting: { status: 409, what: "Uploaded calls are being deleted right now.", next: "Wait a few minutes until that has finished, then try again." },
});
