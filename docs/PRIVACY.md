# Ignis and your privacy

> **DRAFT. NOT REVIEWED BY A LAWYER. DO NOT PUBLISH OR SEND TO ANYONE AS IT IS.**
>
> This page describes the software as it is built on 2026-11-27. It has been tested with stand-ins only. No speech, AI or voice company has been chosen or called with real data. Nothing has been deployed. Items marked **To be confirmed** are open. Section 17 lists them, and the places where the software does not yet match our own rules.

This page is for people whose employer uses Ignis, and for guests who join their meetings.

## 1. The short version

- Ignis does not save recordings of your voice. The speech company we pick may keep audio for a time (section 15).
- Ignis does save some text of what you say. It does not save your sentences from Windows computers (section 2).
- Your hints, words, practice and reports are for you only. The exceptions are in sections 6, 13 and 14.
- Your admin sees counts about groups, not your mistakes.
- If you choose to share a transcript, other people from that meeting can read your words. This can include your manager.
- You can export and delete your data. Some things stay (section 10). After your account is closed, you can only delete in the product; ask for copies (section 9).
- Ignis does not guess your emotions. It gives you no score and no ranking.

## 2. When Ignis listens

- On your computer, Ignis starts only when you click. It stops when you stop it or the meeting ends.
- While it is on, the app shows an "Ignis on" badge.
- The app offers a notice to paste into the meeting chat. Your company can require you to tick that you posted it.
- If you share the transcript (section 7), the notice says that what you say is shared as text with people in the meeting who also share, and does not call Ignis private. The app also uses this wording when it cannot find out whether you share. The app checks about every 30 seconds, so a change you just made on the website can take a moment. **The wording needs legal review.**
- Ignis takes your microphone. It can also take your computer's sound, so it hears the others.
- **"Your computer's sound" can mean everything your computer plays, not only the call.**
- **On Windows there is no echo cancellation yet.** Without headphones, other people's voices can reach your microphone, and Ignis may treat their words as yours. So until this is fixed, **our servers keep none of your sentences from a Windows computer**: none are stored, none go into a shared transcript, your reports quote none, and your saved words do not keep what was heard. The same applies to practice, and to a computer app that does not say which system it runs on.
- What still happens on Windows: live help works as usual, so audio and text still go to the companies in section 4. Cards and saved words are still kept: the word suggested and its meaning, which can be the word that was said. Your report still counts kinds of mistakes, and your words can move forward. Any of these can come from another person's voice, and the kinds of mistakes are counted in the team view.
- The app is meant to send audio only when it detects speech, plus a short moment around it.

Capture has not been tested on real Mac or Windows machines. **To be confirmed.**

## 3. What happens to audio and other people's words

Audio is sent to our servers and to a speech-to-text company, which turns it into text. We do not save the audio. Voice recognition (section 11) and practice also process audio in memory. What the speech company keeps is covered in section 15.

Words from other people in the call audio are shown on your screen and used to help you. We do not save their sentences. There are exceptions:

- A person who agreed to voice recognition can be recognised. Their sentences are then saved for them (section 11).
- A card about someone else's sentence can be saved for you. It holds the expression and its meaning, not their sentence.

If you and a colleague use Ignis in the same meeting, what your colleague says can be used to explain things to you. Your colleague may get an explanation of an expression **you** used, or a note about how a phrase is often understood. You do not see it. They never see your hints.

## 4. What an AI company receives

To help you, Ignis sends text to an AI company:

- your sentence and up to six sentences before it, which can include other people's words;
- your company's approved terms;
- after a meeting, your own sentences, to write your report;
- for practice, what you say, plus material from your past words and mistakes;
- when someone translates a shared transcript, its lines;
- for your company glossary, messages from Slack channels chosen for this (section 12).

The speech-to-text company also gets a list of words to listen for. It can include company terms and colleagues' names. A speech-output company gets the text that Ignis says aloud, such as answers, translations and practice replies.

## 5. What is saved, and for how long

Your company chooses how long sentences are kept: **0 to 90 days**. The usual value is 30. A shorter setting for sentences does not delete what is already saved.

Companies on the Enterprise plan can also choose how long private reports are kept (**0 to 12 months**, usually 12) and how long the log of admin actions is kept (**12 to 84 months**, usually 24). **A shorter choice here does apply to what is already saved.** Older reports are deleted at the next hourly clean-up. With 0 months, no reports are written and the existing ones are deleted. A shorter period for the log of admin actions starts **30 days after the change**: until then the log is kept for the longest period that applied in those 30 days. A longer period applies at once. If a company leaves the Enterprise plan, its chosen periods stay until it returns to the usual ones.

| What | How long |
|---|---|
| Audio | Not saved |
| Your own sentences, including your practice sentences | Your company's setting. With 0 days, or from Windows, they are not saved. For guests, at most 30 days |
| Cards shown to you, and your feedback on them | Same as your sentences |
| Your saved words, how far each one has moved, and each time you needed one, **including the words you said at that moment** | Until you delete your data. With 0 days, or from Windows, the words you said are not kept |
| Your private reports. **They contain some of your sentences**, with corrections | Your company's setting, 0 to 12 months (usually 12). With 0 months none are written. With 0 days, or from Windows, a report quotes nothing you said: only kinds of mistakes, how often, and the words you needed |
| Practice scenes (who you played with, the topic, target words) | 30 days |
| Shared transcript lines | Your company's setting, at most 30 days. None with 0 days |
| Your voiceprint, if you made one | Until you withdraw, leave, or do not use it for 3 years |
| Records of your consents | Until you delete your data |
| Records of sessions and meetings, including who was in them (times, codes, no words) | 12 months after the session ends |
| Listening-help time | At most 12 months (counted by calendar month) |
| Your devices, and room devices | Removed after 12 months without use. A room device then has to be paired again |
| Which sentences were recognised by your voice (ids and times, no words), if voice recognition was used | Decided target (`D-141`, #49): company retention setting (default 30 days, at most 90), auto-purged; enforcement migration required before switching voice recognition on |
| Your account (name, email, languages, team, role) | No time limit. It stays even after you delete your data |
| Company glossary, and a count of how often each term was said (no names) | While your company uses Ignis |
| Log of admin actions | Your company's setting, 12 to 84 months (usually 24). A shorter setting starts 30 days after the change |
| Team view counts | About 6 months |
| Items waiting to be processed (can contain text) | Removed when processed; meant to last at most 24 hours |
| Short-lived meeting setup data (can contain your recent words) | At most 4 hours |
| Technical logs (ids and timings, no text) | 30 days planned |
| Database backups | 7 days planned. Deleted text can survive there until then. A final copy made when a database is shut down has no end date. **To be confirmed** |

Expired data is removed by a job that runs every hour.

## 6. Who can read what

| What | Who |
|---|---|
| Your saved sentences, words, reports, practice | You. No screen or request lets a colleague, manager or admin read these private copies. The shared transcript is separate (section 7) |
| Your cards and hints during a meeting | You. In a meeting room, spoken answers are heard by everyone (section 13) |
| Shared transcript | See section 7 |
| Company glossary | Admins. Members' Ignis uses the approved terms |
| Your name and languages | Colleagues in your meetings |
| Member list (name, email, role, team, status), settings, admin log, rooms | Admins |
| Your voiceprint | No person through the product. It is only used for matching |

Your digest is worked out when you ask for it. It is not stored.

**Limits you should know:**

- The people who run the servers and database could technically reach stored data. The product gives no screen for this. Rules for staff access are not written yet. **To be confirmed.**
- Sign-in links go to your work email. Whoever controls that mailbox, including your company's email administrators, could use a link to sign in as you. This stays true after you leave (section 10).
- With single sign-on, see section 14.
- A sign-in lasts 12 hours. There is no "sign out everywhere".

## 7. The shared transcript

This is off for you until you agree. Agreeing once covers **all later meetings**, until you withdraw.

**What goes in.** The text of what you say into your own microphone, in meetings with Ignis on. Practice, rooms and sentences recognised by voice do not go in. Nothing from a Windows computer goes in, and no mark is left from it (section 2). Hints, words and practice are never part of it.

**People who do not share.** Their words are not saved there. A mark shows that someone spoke, with the time and the language, and no name. The screen calls this "Someone who isn't sharing spoke". It can be someone who uses Ignis and does not share, or someone who does not use Ignis. In a small meeting, it is easy to guess who it was. These marks are kept as long as the lines.

**Who can read it.** A person can read a meeting's transcript on the website, after the meeting, if:

- they are sharing now,
- they were sharing when the meeting ended, and
- their own Ignis was on in that meeting while something in it was being said.

This can include your manager, if they meet those rules. Admins get no extra access.

Note:

- A reader sees all the lines of that meeting, including parts when their own Ignis was off.
- Someone who agrees to share **after** a meeting ended cannot read it. Their choice applies to later meetings. If a meeting is started again and ends again, each part is judged by the end that followed it.
- Readers see the names of participants who share.
- Readers can ask for a translation. It is saved with the line.

**Withdrawing** removes your lines from every shared transcript. It does not undo what others already read or copied.

The consent text shown in the app is a draft. **To be confirmed** by legal review, including whether one standing consent is enough.

## 8. What your admin sees about the team

The team view shows counts only, with no names:

- active users and meetings;
- words and expressions the team needed;
- kinds of mistakes;
- expressions that were explained to listeners;
- how many saved words moved forward;
- a weekly trend.

Rules:

- Nothing is shown for a week with fewer than 3 active people. The number of active users and meetings are totals, not figures about some of the people.
- A figure appears only if at least 3 different people are behind it, in that week, **and at least 2 other active people are not**. A figure that covers everyone, or everyone but one, is hidden. So a week with fewer than 5 active people shows only the number of active users and meetings.
- Weeks are counted once, about a day after they end. Later deletions do not change them.
- Guests are not counted.

**This lowers the risk but does not remove it.** An admin who knows things from outside Ignis, or colleagues who share what they know, might still work out something about one person.

Today you cannot leave your data out of these counts.

## 9. Getting a copy of your data

While your account is active, you can ask for an export. You get a zip file with: your profile, words, the times you needed them, reports, your saved sentences, your shared lines, practice scenes, consents (and voiceprint dates), and your feedback.

- The file can be downloaded for 24 hours, then it is deleted. We try to email you when it is ready.
- Only you can ask for your export. An admin cannot.
- **After your account is closed there is no export in the product.** Contact Ignis support (or your company admin) with alternate identity verification (such as an alternate personal email and workspace confirmation) before requesting deletion (`D-140`, #47).
- An export asked for before your account was closed can no longer be downloaded. If it was not finished, it is not made available and no "ready" email is sent. Any file is deleted shortly after. An email already sent stays in your mailbox.
- The voiceprint itself is not included.
- **Not included today (`D-139`, #48):** cards shown to you, session records, calendar connections, device list, listening-help time, and admin log entries about you. **To be confirmed** whether counsel requires adding any of them.

## 10. Deleting your data

You can delete your data yourself. An admin can also delete a member's data, without seeing it. The admin can see whether that job finished. It cannot be undone. Database backups keep deleted data for 7 days (section 5).

**It removes:** your sentences, shared lines and translations, cards and feedback, saved words, reports, practice scenes, voiceprint and consents, session records, your devices, listening-help time, and old export files. Your meetings in progress end. Cards that colleagues got about your saved sentences are removed too. Your calendar is disconnected. If the connection service fails to disconnect it, the connection record stays.

**It keeps:**

- your account;
- the log of admin actions;
- team counts that name nobody;
- records of the request (7 days) and ids of erased sessions (2 days);
- records without your words, such as the meeting itself, and the link between your account and your company's identity system;
- backups, until they expire (section 5).

Deleting here does not delete emails already sent, or anything an outside company kept (section 15). Terms already added to the company glossary stay.

**Leaving your company.** When your account is deactivated, your voiceprint, voice consent, lines recognised by voice and shared lines are removed. **Everything else stays**, including your saved words and reports.

You can still delete it yourself: ask for a sign-in link on the website with the same email address. The link opens a page that only deletes your data and shows whether that finished; nothing else is open. It gives no copy: for a copy, ask Ignis or your company, and your identity is checked (section 9). Ask **before** you delete. This also works if your company uses single sign-on. The website then says you must use single sign-on, and the link is still emailed to you.

**Limits:** the link goes to your account's email address. If that is your work address and your former employer still controls that mailbox, you may not receive it and **your former employer could use it to delete your data** (it cannot use the link to download your data). If you have lost access to that mailbox, ask Ignis support with alternate identity verification before any deletion (`D-140`, #50).

## 11. Voice recognition (switched off)

Voice recognition is **off**. It must stay off outside test systems until a legal review is done. No real voice model has been chosen.

If it is switched on one day:

- It is optional, with a separate consent. A voiceprint is biometric data.
- You read a short text aloud. We keep numbers that describe your voice, encrypted with their own key. We do not keep the recording.
- It is used to recognise you in your company's meetings that you join or are invited to: in a meeting room, or in a colleague's call audio.
- To find consenting people, **other voices in that audio are also analysed for a moment**, including people who did not agree. Their results are not saved.
- Recognised sentences are saved for you only.
- Deleting your voiceprint also deletes the sentences recognised as yours and what came from them, such as cards, words and reports of those sessions.
- If the voiceprint simply expires after 3 years without use, those items are not removed early.

**Guests.** Any member of a company (not a guest) can add an outside person with their name and email. This creates an account without asking first. A guest can only read their own kept sentences, manage voice recognition, and export or delete their own data. A guest's recognised sentences are kept for the company's setting, **at most 30 days**. To read them, a guest signs in on the website with a link sent to their email. The page lists their own sentences, newest first, with the date each one is deleted. It has no meanings or translations. The product shows this page to no one but the guest (see the limits in section 6). A deactivated guest cannot read it: they can only delete their data (section 10). If your own company later adds your email, the guest account and its data are deleted.

## 12. Calendar and company glossary

**Calendar.** You may connect your own calendar. Enterprise companies may also connect a team calendar. Ignis reads events around the current time (titles, times, people invited, places) to find your meeting and who is in it. It stores a scrambled code for the meeting, not the title. The connection goes through a connection service (section 15).

**Glossary.** Admins add terms. For Enterprise companies, an operator can also read **messages from chosen Slack channels** and send them to an AI company to find terms. Ignis does not save the messages. It saves proposed terms and meanings, for an admin to approve.

## 13. Meeting rooms

The room device hardware is **not built yet**. Only a simulation exists. The plan, as built in software:

- It starts by its button. A spoken wake phrase is not working yet.
- A light shows when it is listening. A faint light means it is waiting. A mute switch is meant to cut power to the microphones. **To be confirmed** on real hardware.
- It captures everyone in the room.
- To get cards, you join with your phone's web page, and someone presses the room button. You choose "This is me" to claim your seat.
- Speech from your seat is saved and reported as yours. **Direction can be wrong**, so a neighbour's words could be saved as yours.
- Speech that cannot be matched to one person is not saved. It is still turned into text while the meeting runs.
- In the Team profile, answers to "how do you say" questions are spoken aloud, so the room knows who asked. Interpreter translations are spoken aloud.
- The Boardroom profile keeps the room silent unless an admin allows the interpreter.

Cards on a phone's lock screen are not built.

## 14. Signing in with your company's single sign-on

Some companies use single sign-on (SSO).

**Your company's identity-system administrator could sign in to Ignis as you.** They would then see what you see: your sentences, words, reports and transcripts. There is no second check today.

- We try to email you each time your account signs in this way. If the email fails, the sign-in still happens. **To be confirmed** that email works in the real service.
- The contract with customers must forbid this kind of impersonation. That clause is **to be confirmed** by legal review. It is not written yet.
- If you get a sign-in email and it was not you, tell your company's administrator or Ignis.

## 15. Companies that would process your data

**None of the speech, AI or speech-output companies is chosen.** Those marked as candidates may never be used. No agreement is signed. **Zero data retention is not confirmed for any company.** The notes were read on the companies' own public pages on 2026-11-27 and 2026-11-28, not in a contract or a test. The pages are linked in [the subprocessor list](SUBPROCESSORS.md).

One or two of the AI companies may be used. A second one may get the same text as a backup. Unpaid Google (Gemini) keys allow training and human review; these must not be used.

<!-- subprocessors:start (generated by scripts/security-docs.sh) -->
| Company | Purpose | What it gets | Where | How long it keeps it | Training |
|---|---|---|---|---|---|
| Deepgram. Candidate, not chosen | Speech to text | Audio, word lists (company terms, colleagues' names) | Its global endpoint, which the code uses, processes in the United States today, carries no data residency guarantee, and may serve traffic outside the United States after 2027-01-31. Regional endpoints exist for the US, EU, Australia and India (none in Brazil). Full in-region processing requires both a regional endpoint and mip_opt_out=true; account and billing metadata are always processed in the United States. | By default requests join its model improvement programme and are retained. With mip_opt_out=true, which the code sends, its documentation says audio and transcripts are retained only for the duration needed to process the request and not stored after the response. Request metadata and usage logs are retrievable for 90 days (summarised usage longer). Keyterms (company terms and colleagues' names) appear in usage records unless redact_usage=true is also set; the code sends both. Its self-serve Terms of Service (updated 2026-08-06) do not contractually state zero retention, exclude Your Content from Confidential Information, and exclude support statements from the agreement; no public DPA is posted (must be requested). **To be confirmed:** Signed DPA and contractual zero-retention and confidentiality terms (deferred until real investors or customers; needs a lawyer), and whether error or troubleshooting logs exclude opted-out Customer Data. | Only data in the model improvement programme is used for training; the code sends mip_opt_out=true per request. Without MIP opt-out or a DPA, Deepgram may also share data with third-party speech providers for comparative benchmarking. **To be confirmed:** Account-wide opt-out enforcement, and whether mip_opt_out=true applies on free credits or affects pricing or discounts. |
| Soniox. Candidate, not chosen | Speech to text | Audio, word lists | Data Residency / Sovereign Cloud keeps processing and storage in the chosen region (US, EU, Japan and India). Account, usage and billing data may be processed outside the chosen region. **To be confirmed:** Which region stt-rt.soniox.com uses. | Real-time/Streaming API processes audio transiently in memory with zero data retention of raw audio and transcripts by default; Async API only stores when configured and auto-deletes after 30 days. Operational and billing metadata logs are content-free. **To be confirmed:** Signed customer DPA. | Customer audio, transcripts and metadata sent to the API are never used for model training. |
| Gladia. Candidate, not chosen | Speech to text | Audio, word lists | Processing occurs in EU (France/OVH) and US clusters. | Paid plans (Starter, Growth, Enterprise) store audio and transcripts for 3 weeks by default (core API metadata 1 year); Zero Data Retention (immediate deletion after processing) is Enterprise-only (non-Enterprise plans without ZDR conflict with AGENTS.md 8.4). **To be confirmed:** Signed customer DPA and Enterprise Zero Data Retention agreement. | Growth and Enterprise plans are never used for model training by default; Starter and Free plans may be used for training. Its pricing page says self-serve accounts are used for training unless they opt out from their profile. **To be confirmed:** Conflict between pricing and security pages on self-serve opt-out for Starter/Free plans. |
| AssemblyAI. Candidate, not chosen | Speech to text | Audio, word lists | The default address, which the code uses, may process in any of its US or EU locations; dedicated EU servers are also offered. | Streaming API provides zero data retention of audio and transcripts only for accounts opted out of model training (minimal operational and billing metadata is kept). **To be confirmed:** Retention when the account is not opted out of model training, and signed customer DPA. | Without opt-out, files may be used for model training as the contract permits after PII redaction. Paid Owner/Admin toggles opt-out in Dashboard -> Data Controls (applies to future requests only); EU servers and HIPAA BAA accounts are automatically excluded from training by default. |
| ElevenLabs. Candidate, not chosen | Speech to text and speech output | Audio and word lists (speech to text), text to be spoken (speech output) | Stored in the US as standard; EU, India and Singapore only for Enterprise customers. | Retains data by default; Zero Retention Mode (transient in-memory processing, immediate deletion after request, no DB storage, restricted email logging) is Enterprise-only (code sends enable_logging=false only when IGNIS_ELEVENLABS_ZERO_RETENTION=true). | Self-serve accounts allow training on inputs and outputs by default unless toggled off in Terms and privacy -> Data use -> "Improve the models for everyone". Once toggled off, new data is excluded from training; Enterprise customer data is not trained on by default. **To be confirmed:** What happens to data sent before opting out, and business agreement / signed DPA specifics. |
| Anthropic. Candidate, not chosen | AI model | Text (what you said and the context around it, company terms, past words and mistakes, chosen Slack messages) | Models may run in any geography by default (the code does not restrict it); stored data is in the US. | Commercial API inputs and outputs are retained up to 30 days by default (with exceptions such as usage policy enforcement and law). Zero data retention requires an arrangement with Anthropic sales; flagged safety/policy content may still be kept even then. | Commercial API inputs and outputs are not used for model training by default. |
| Google (Gemini API). Candidate, not chosen | AI model | Text, as for the other AI models | Data may be stored transiently or cached in any country where Google or its agents have facilities. | Gemini API (Paid Services) prompts and responses are retained 55 days in restricted-access abuse-monitoring logs; zero data retention requires Vertex AI under Cloud DPA. | Paid Services: Google does not use prompts or responses to improve its products. Unpaid Services: used to improve products and human reviewers may read them (forbidden for Ignis). |
| OpenAI. Candidate, not chosen | AI model | Text, as for the other AI models | A standard project is Global; regional processing or storage is for eligible organisations. | With store=false sent by code, API abuse-monitoring logs are still retained up to 30 days by default; zero data retention requires prior OpenAI approval. | API data is not used to train OpenAI models unless the customer explicitly opts in. |
| Cartesia. Candidate, not chosen | Speech output | Text to be spoken | The default address, which the code uses, routes each request to the closest endpoint; fixed regions are for Enterprise customers. | Zero retention is for Enterprise customers and switched on in the account. Otherwise personal data is retained as long as necessary for the purpose. | **To be confirmed:** Training on content when zero retention is off: its data processing addendum, as read, does not say. |
| Amazon Web Services (hosting, database, cache, files, secrets, logs). Decided, no agreement | Hosting, database, cache, export files, secrets, logs, images | All stored data; audio and text pass through the services in memory | The customer chooses the region; AWS does not move content out of it without agreement, except to provide services the customer started or to obey the law. **To be confirmed:** The first region (São Paulo is proposed). The region directory holds company email domains only. | **To be confirmed:** Set by us in Terraform, never deployed: database backups 7 days, logs 30 days, export files 7 days, no cache snapshots. | AWS says it does not access or use customer content without agreement. |
| Amazon SES. Decided, no agreement | Email | Your address and the message (sign-in link, export ready, sign-in notice) | Offered in São Paulo and US East; the code uses the deployment's region. By default a message is sent unencrypted if the receiving server does not support encryption. With a configuration set whose TLS policy is REQUIRE, it sends only over a secure connection and otherwise drops the message. **To be confirmed:** Our mail setting requires TLS: it is in the Terraform, which is written, not deployed. | **To be confirmed:** How long SES keeps messages and delivery data. | **To be confirmed:** Use of message content. |
| WorkOS. Decided, no agreement | Single sign-on and directory sync (Enterprise) | Company id and email domains; sign-in and directory details of members from the company's identity system | Processes data in the United States. | Deletes personal data when the agreement ends; backups follow its own schedule. **To be confirmed:** Retention while the agreement runs. | Its addendum lets it use data to improve its services where the law permits. **To be confirmed:** Training of models. |
| Nango. Decided, no agreement | Connections to calendars and Slack | Our ids; the access to your calendar or Slack, and the data read through it | Its cloud service is hosted on AWS in the US. | Logs are kept 15 days, without request or response bodies; access credentials are stored encrypted. **To be confirmed:** How long connections stay after deletion. | **To be confirmed:** Use of data for training. |
| Google (Calendar). Your own system | A calendar you connect | Requests to read your events | **To be confirmed:** Your company's own agreement with Google. | **To be confirmed:** Your company's own agreement. | **To be confirmed:** Your company's own agreement. |
| Microsoft (Microsoft 365 calendar). Your own system | A calendar you connect | Requests to read your events | **To be confirmed:** Your company's own agreement with Microsoft. | **To be confirmed:** Your company's own agreement. | **To be confirmed:** Your company's own agreement. |
| Slack. Your own system | Channels chosen for the company glossary | Requests to read those channels | **To be confirmed:** Your company's own agreement with Slack. | **To be confirmed:** Your company's own agreement. | **To be confirmed:** Your company's own agreement. |
<!-- subprocessors:end -->

We do not train AI models on your company's data. Whether each company above does not either must be fixed by contract. **To be confirmed.**

**Your data can be processed outside your country and outside your company's region.** A company's region is where Ignis itself keeps stored data. Several companies above process or keep data in the United States, in other places, or anywhere they operate. Which of them apply to you is **to be confirmed**.

## 16. Questions and complaints

**To be confirmed:** who to contact at Ignis, who at your company, who is the data controller, the legal basis, your rights under LGPD, GDPR and US laws, and how to complain to an authority.

## 17. Open before this page can be published

This section is for the team. Remove it only when each item is settled.

- Legal review of the whole page, the consent texts, voice recognition, the shared transcript and the SSO clause.
- The wording of the meeting-chat notice for someone who shares.
- Saved words keep the word suggested and its meaning, which can be a word that was said, even with 0 days or from Windows.
- A former employer who controls the mailbox could use a deactivated person's data link to delete their data.
- Copies for closed accounts: the process and the identity check are not written.
- Records of which sentences were recognised by voice have no time limit.
- Windows without headphones can still produce cards, words and mistake counts from others' words.
- The export leaves out some data.
- Vendors, retention terms, region, staff access, backups, email delivery and contacts.
- Companies that keep or process data outside the company's region (section 15), and what the law needs for those transfers.
- Email is set to require an encrypted connection (written, not deployed or tried). A mail server that does not support encryption would get nothing: the person would get no sign-in link or notice, and Ignis would not be told.
