const cash = ['Show my cash flow', 'Summarize my cash flow over the last six months.', 'cashFlow'];
const categories = ['See spending by category', 'Explain my top spending categories this month.', 'category'];
const merchants = ['See spending by merchant', 'Which merchants account for the most spending this month?', 'merchant'];
const drivers = ['Find what drove my spending', 'What drove spending in my highest-spending month?', 'spendingDrivers'];
const days = ['Find my highest-spending day', 'Which day did I spend the most in the last 90 days?', 'dailySpending'];

const prompts = {
  '/': [cash, days, drivers],
  '/trends': [cash, drivers, ['Compare recent months', 'Compare income and spending for the last two complete months.', 'cashFlow']],
  '/transactions': [categories, days, cash, ['Organize transactions', 'How do I use categories and rules to organize my transactions?']],
  '/merchants': [merchants, ['Organize merchant names', 'Explain when to rename a merchant or merge duplicate merchants.']],
  '/insights': [days, drivers, categories, merchants],
  '/transfers': [['Summarize outgoing transfers', 'Summarize my outgoing transfers this month.', 'transfers'], cash],
  '/splits': [['Summarize my bill splits', 'Explain how many of my bill splits are active or settled.', 'splits']],
  '/bills': [['Summarize my recurring bills', 'Explain my confirmed recurring bills and expected monthly total.', 'bills']],
  '/budgets': [['Summarize my budget limits', 'Summarize my existing category budget limits.', 'budgets'], categories],
  '/goals': [['Review my savings progress', 'Summarize how much I have saved toward my active goals.', 'goals']],
  '/investments': [['Review tracked deposits', 'Summarize the deposits I track and any upcoming maturities.', 'investments']],
  '/reports': [cash, categories],
  '/settings': [['Set up AI', 'Explain how to connect my Gemini API key and what data is shared in the assistant.']],
};

export const getAssistantPrompts = path => prompts[path] || [cash, categories];

const attachmentFollowUps = {
  cashFlow: ['Compare recent months', 'Compare my income and spending for the last two complete months.'],
  spendingDrivers: ['Show the biggest categories', 'Which categories contributed most to my highest-spending month, and how much did I spend in each?'],
  category: ['Rank my top three categories', 'What were my top three spending categories this month, and how much did I spend in each?'],
  merchant: ['Compare my top merchants', 'How do my three highest-spending merchants compare this month?'],
  transfers: ['How much did I transfer?', 'How much did I transfer out this month, and how many outgoing transfer rows were recorded?'],
  splits: ['How many splits are settled?', 'How many of my recorded bill splits are settled, and how many are active?'],
  budgets: ['What are my combined limits?', 'What is my combined monthly limit across my configured category budgets?'],
  goals: ['How much is left to save?', 'How much more do I need to save to reach the combined target for my active goals?'],
  bills: ['What is my monthly bill total?', 'How much do my confirmed monthly recurring bills add up to?'],
  investments: ['Any upcoming maturities?', 'How many tracked deposits have a recorded maturity date in the next 30 days?'],
};

export function getAttachmentPrompts(attachment) {
  const primary = Object.values(prompts).flat().find(prompt => prompt[2] === attachment);
  const followUp = attachmentFollowUps[attachment];
  return [primary, followUp].filter(Boolean);
}
