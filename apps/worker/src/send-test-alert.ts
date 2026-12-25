/** Sends one test alert with the settings of the machine it runs on. Prints whether it worked, never a value. See docs/alerts.md. */
import { createOperatorAlert } from "@norinote/telegram";

const alert = createOperatorAlert({
  token: process.env.TELEGRAM_BOT_TOKEN,
  chatId: process.env.ALERT_TELEGRAM_CHAT_ID,
  onFailed: (_key, error) => { console.log(`Not sent: ${error}. Check the chat ID, and that you pressed Start in the bot's chat.`); process.exitCode = 1; },
});
if (alert) {
  console.log("Sending a test alert. If no error follows, it is in your Telegram.");
  alert("test", "Nori test alert: alerts are on.");
} else {
  console.log("Alerts are off: TELEGRAM_BOT_TOKEN or ALERT_TELEGRAM_CHAT_ID is not set here.");
  process.exitCode = 1;
}
