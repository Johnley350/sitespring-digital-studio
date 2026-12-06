# 3. Lead tracking workflow (uses Admin > Prospects, Quotes, Clients)
Prospect stages: new -> contacted -> replied -> meeting -> proposal -> won | lost | not_a_fit.

| Stage | Meaning | Next action | Follow-up rule |
|---|---|---|---|
| new | found, not yet contacted | send first message | set Next follow-up = today |
| contacted | first message sent | wait | use "Followed up (+3 days)" after each touch; stop after 3 touches |
| replied | they answered | book a call | respond same business day |
| meeting | call/visit scheduled or done | send quote within 24 hours | next follow-up = day after quote |
| proposal | quote sent (create it in Quotes) | follow up day 2 and day 7 | then close as lost if silent for 14 days |
| won | accepted | "Won -> client", then Quote -> "Create draft invoices" | start onboarding checklist |
| lost / not_a_fit | declined or unsuitable | record reason in notes | never contact again unless they ask |

## Daily 20-minute routine
1. Open Admin > Dashboard: handle "Follow-ups due today or overdue" first.
2. Send the day's new outreach (see 30-day plan for volume).
3. Log every touch the same day (notes + "Followed up").
4. Weekly (Friday): count new / contacted / replied / meetings / quotes / won, and write one thing to change next week.

## Measure (so you learn what works)
Reply rate = replies / messages sent. Meeting rate = meetings / replies. Close rate = won / quotes. Do not assume any rate in advance; use your first 100 messages to find yours.

## Money handoff
Won quote -> Create draft invoices (deposit + balance) -> review -> mark Sent -> client pays by manual method today (or PayPal online after sandbox testing and your go-live approval) -> Mark paid only when money arrived.
