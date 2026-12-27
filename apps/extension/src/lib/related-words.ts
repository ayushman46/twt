/**
 * Everyday words that mean nearly the same, for a library search that found no post with every word as typed: "charging yearly"
 * → annual pricing. On the device, English only (crossscript.ts has Hindi), and deliberately short: work, money, writing,
 * software, health. A word whose other forms or second meaning would lead somewhere else is left out, or stands on one side
 * only: "ship" is found for launch, but shipping is no launch; "training" is found for exercise, but to train a model is none.
 *
 * "a b c": typing any of them also finds the others. "a b > c d": typing a or b also finds c and d, not the other way round,
 * and not each other. "_" is a space. Every form of a word counts (hire, hiring, hired), so one is enough. "=fired" is that
 * very word and none of its forms: a fire is no layoff.
 */
import { wordsOf } from './word-forms';

const RELATED = `
yearly annual annually
monthly > month
weekly > week
daily > every_day
charge cost fee > price pricing
price pricing cost
expensive costly > price cost
cheap cheaper affordable inexpensive
money > cash finance fund
cash > money
salary wage compensation
salary wage compensation > pay
pay paid payment > price fee
subscription > pricing plan
discount coupon
discount coupon > deal
buy purchase
sell sale
revenue income earnings mrr arr
profit > margin earnings
=saving =savings > fund
budget > spending finance
invest > stocks fund
investor vc venture_capital
investors > vc fund
fundraising > funding investor
=stocks =shares > stocks shares equity
crypto cryptocurrency > bitcoin ethereum blockchain
=coin coins > bitcoin crypto token
tax taxes > irs deduction
debt loan
hire hiring recruit recruiting recruitment
job jobs vacancy > hiring career role
career > job
employee staff > team
employer company
company business startup
boss manager
colleague coworker teammate
quit resign
layoff laid_off
=fired > layoff laid_off
interview > hiring candidate
resume cv
founder entrepreneur
customer buyer
customer buyer > client
customers users
user customer
audience > followers subscribers readers
followers subscribers
readers > subscribers audience
growth > grow scale
marketing > advertising promotion
ad ads advert advertising
ad ads advert > copywriting marketing
brand branding
launch release
launch release > ship
feedback > review
meeting meetings > calls
email mail inbox
newsletter > subscribers email
website site webpage web_page
website site > landing_page homepage
app > application software
software > program code
programmer developer engineer coder
programming coding
backend > server database engineer
frontend front_end > react css ui
database db > postgres sqlite sql
bug error defect
crash outage incident > postmortem failure
outage incident > postmortem
fail failure
error mistake
slow > performance latency
quick =fast speedy
speed > performance
faster > performance quick
pr pull_request
test testing > qa
deploy deployment release
tool tools > software plugin app
plugin extension add-on
compare comparison diff
difference > diff compare
architecture > system_design design
security secure > vulnerability privacy
privacy > tracking cookie
password credentials
ai artificial_intelligence > llm gpt machine_learning
llm llms language_model
chatgpt gpt
chatbot > llm agent assistant
bot > agent
prompt prompting > prompt_engineering
laptop computer
computer > laptop machine
phone smartphone mobile
picture photo
picture photo > image
video > clip footage
drawing > sketch illustration
design designer > ui ux
font fonts typeface > typography
colour > palette
animation animate > transition motion
layout > grid spacing
inspiration ideas
write writing > essay
essay article
article essay > blog
document doc
memo > document note
edit editing > rewrite revise
paragraph > sentence
note notes note-taking
=books > reading novel
read > reading
study > research paper
studying > learning study
research study
paper papers > research study
experiment > study trial
learn learning > course study
lesson > course tutorial
course tutorial
course tutorial > class
tutorial guide walkthrough
guide > tutorial how-to handbook
beginner beginners newbie > basics introduction
basics fundamentals foundations
explanation > explained explain
simple easy
hard difficult
teach teaching > course lesson
advice tips > guide lessons
=tip =tips > advice
example > template sample
template > framework example
checklist > steps list
method technique approach
plan strategy
strategy > plan framework
goal target objective
decide decision > choose choice
choose pick select
choice > decision option
start begin
stop quit
fix repair solve
problem issue challenge
reason > why
important essential crucial
useful helpful
funny joke humor > meme lol
joke meme
news announcement
trend > trending
podcast > episode
talk speech > conversation presentation
presentation slides deck
conversation chat > talk
productivity > focus routine deep_work
concentrate concentration > focus deep_work
focus concentrate > deep_work
distraction distractions > focus
habit > routine
routine habit > ritual
time_management > productivity
procrastination > focus habit
remote wfh work_from_home
office workplace
travel trip
travel trip > flight vacation
vacation holiday
health > fitness wellness
exercise workout
exercise workout > training
exercise workout > cardio lifting gym fitness
gym > workout lifting
fitness > workout exercise cardio
jog jogging > running cardio
walking > walk steps
diet nutrition > food eating
food > meal recipe cooking
cook cooking > recipe
meal > recipe food
muscle > strength protein lifting
sleep asleep insomnia
tired fatigue > sleep
bedtime > sleep
coffee caffeine
doctor physician > medical clinical
medical medicine clinical
medicine > drug
drug medication
illness disease sickness
anxiety stress > mental_health
happy happiness > joy
ageing aging > longevity
astronomy astronomer > telescope galaxy stars
science scientific > research
climate > global_warming carbon emissions
energy > electricity solar
car cars vehicle automobile
house > home
rent lease
city town
child kid
children kids parenting
law legal > regulation
lawyer attorney
rule rules regulation > policy
government > policy politics
election vote
history historical
statistics stats > data
data > dataset statistics
dataset > data csv
chart graph > visualization dashboard
spreadsheet excel > csv sheet
report > analysis
math maths mathematics
open_source oss
legal > law contract
contract agreement
negotiate negotiation > bargaining
`;

let byForm: Map<string, readonly string[]> | null = null;

function read(): Map<string, readonly string[]> {
  const map = new Map<string, Set<string>>();
  const add = (word: string, to: string[]) => {
    const only = word.startsWith('=');
    const from = only ? word.slice(1) : word;
    for (const form of only ? [from] : wordsOf(from)) {
      const set = map.get(form) ?? new Set<string>();
      for (const w of to) if (w !== from) set.add(w);
      map.set(form, set);
    }
  };
  for (const line of RELATED.trim().split('\n')) {
    const [left, right] = line.split(' > ').map((part) => part.split(' ').map((w) => w.replaceAll('_', ' ')));
    for (const w of left!) add(w, (right ?? left!).map((x) => x.replace('=', '')));
  }
  return new Map([...map].map(([w, set]) => [w, [...set]]));
}

/** Words that mean nearly the same as this one, in any of its forms. Empty for most. */
export function relatedTo(word: string): readonly string[] {
  return (byForm ??= read()).get(word) ?? [];
}
