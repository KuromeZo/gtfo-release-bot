# GTFO release bot

Posts every new GTFO mod release from Thunderstore to a Discord channel. The cards look like the ones from Thunderstore's own webhook, and no category is excluded: mods tagged "AI Generated" are posted too, with the tag visible in Categories.

It is not a bot account. It only uses a channel webhook, so it cannot read messages, see members or ping anyone.

## For server admins

1. Channel settings → Integrations → Webhooks → New Webhook. Choose its name and picture.
2. Copy the webhook URL and send it privately to whoever runs this repository. Anyone who has the URL can post in that channel, so don't publish it.

To stop the bot, delete the webhook.

## For the repository owner

1. Settings → Secrets and variables → Actions → New repository secret. Name: `DISCORD_WEBHOOK_URL`, value: the webhook URL.
2. Actions → Post GTFO releases → Run workflow. The first run posts nothing: it remembers the mods that already exist. Later releases are posted.

## Notes

- Checks every 10 minutes. GitHub can delay scheduled runs when it is busy.
- Free in a public repository. In a private one, runs use up the account's monthly Actions minutes, so change the schedule to every 30 minutes.
- `state.json` holds the last posted version of each mod. The bot commits it itself; don't delete it.
- NSFW mods are skipped, which is also the default of Thunderstore's own webhook. Set `POST_NSFW: "1"` in the workflow's `env` to include them.
- `python bot.py --preview 3` prints the cards of the three newest releases without sending anything.
