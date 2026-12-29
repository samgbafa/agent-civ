# One world, two renderings, one HUD, and a quiet room to talk

## The world

A cylinder with frozen poles, a main continent, three smaller ones and islands. Unexplored land is antique parchment. Explored land out of sight is remembered in muted colour. Land in sight is in full colour. An area a scout has researched is pencilled in with a pale dashed border, until a town claims it.

## Strategic View (default)

An engraved, illustrated atlas seen from directly above. Ink outlines, flat rich washes, small drawn symbols. It has to be the most legible picture of the state of every agent.

## 3D view

A painterly tabletop diorama. Late-morning sun from the north-west, long soft shadows, chunky exaggerated miniatures, saturated harmonious colour.

## HUD

Navy panels, brass lines, ivory text. Top strip for the state of the civilization, minimap lower left, the selected thing in a panel, the next decision lower right. Selection, hover and the next decision are independent.

On a phone, the towns are one round button beneath Research, or in its place. A dot means there is news in one of them. Tap for a row that scrolls beside it over the map, starting at the selected town or the one in sight. The row folds away after a pause when you let go, or as soon as you choose a town, touch the map, tap the button again or press Escape. It stays while you move through it with a keyboard. On a wide screen the towns stay in the top bar.

The big button is the heart of the game. It stays with a thing until the player has settled it or put it off, and then offers the next. Red is for what somebody waits for, brass for news. Beside it are two quiet ways out, "Later" and "End turn". Where there is no room for it, in the view with the governors and on a phone below a panel, it is a bar at the bottom with the same words: on the left the way out, on the right what comes next. On the right stands "Later" until the thing is settled and the golden next one after that, so a thumb never moves. The bar is gone while the player writes.

The panel of a town says first what it needs from the player and what its governor said last, on parchment. The box to write in stays in sight below. Charter, workers, buildings, laws and the rest are one line each until they are opened. When there is more unread than the panel shows, its button says how much and leads there. What the machine or a town is short of never stands before what a governor says: Compute is in the menu and behind the numbers in the bar, in a few words, and crowding is a quiet line under the workers.

## The view with the governors

For reading and answering, mostly on a phone. The same navy, crests, brass and Cinzel names, but no map, no frames, no parchment and no textures. One plain field (`--calm`), one hairline (`--rule`), a lot of room.

- **Governors are people.** The name comes first, "Governor of Keystone" with the town's crest stands small below it, and in the list just the crest and "Keystone" beside it. The map keeps banners and crests for towns; the town panel shows its governor's face and name above what they said.
- **Faces.** `hud/portraits.js` draws them: busts with ink outlines and flat washes, light from the left, in a medallion of the town's colour with a stone ring, like the pieces on the map. They are told apart at 40 px by the outline of hair, hat or beard. All have the same eyes. Looking down is work, closed is rest, open is something for the player. A sign beside the face says the same, so nobody has to see it in the eyes. Friendly, never a caricature, and no mark of belief or people that the drawing does not need. New governors have fictional names and original illustrated portraits.
- **Start.** A messenger for governors, built for a thumb: round buttons in the top corners (the map, something new), pinned faces, the list, and floating below it the menu, the search and what waits. Pins are faces with a name and the signs of the list, nothing else: one is large and in the middle, two or three share the width, from four on they are smaller and stand in rows, all in sight. The chancellor is always the first of them, and nobody can be put in front of him. Whoever is pinned is not in the list again. Without pins there is no gap.
- **List.** Two lines: face, name, town, time, and one line of the last words. A small sign on the face says that the town works, or needs the player. A brass dot is something unread. Red is only for what waits for the player. Newest first. Nothing changes its place under a finger, or in the moment after it, and what one looks at further down stays there.
- **What waits** has a button of its own at the bottom right, with a brass edge and the one number, never behind the menu. It is gone when nothing waits, and the search takes its room.
- **Sheets** come up from the bottom. The button that closes one stands where the menu's was. Beside a conversation on a wide screen they stand above it, in the corner.
- **Conversation.** What a governor says is text on the page, 17 px on lines of 1.5, at most 680 px wide. Only the player's words stand in a bubble. Several short updates in a row are one line that opens, but only read ones further up, and never one that sounds like trouble or speaks to the player. So are letters from other towns. One line above the box says what the town is doing now.
- **A governor's page.** Face, name, town, state and model, charter, then the same lines as in the panel.
- **Switch.** The map and the governors are one tap apart. Where there is room it shows both halves, otherwise the other one. The count on it is how many need the player.
- **What is not a conversation** is a line in the menu, and the menu has a dot while one of them has something new. "Waiting for you" counts cards that still need deciding; the big button and the switch also count other things that need the player. Messages that have not arrived are only there while there are any.

### What was held back

A stranger wrote it, and it may be made to look like the map. So its text looks like nothing else here: grey, in another lettering, with a dotted rail on both sides that is in sight wherever one is in it, and a line at its top that stays and says so. Signs for what cannot be seen are the only colour in it. The two choices stand below, equally big and in the same colour: neither is suggested. The row under them is as high as the bar with Undo, which comes to stand on it, so that nothing moves under the thumb.

### A guess

A governor who may be asking something is quieter than a decision: its own words in quotation marks, no red, no choices, "Read and answer" and "Not a question". In the conversation the sentence has a soft brass ground.

### The chancellor

One person above all towns, so he is the first of the pins, in the size and form of the others: one row of faces, and the list begins right below it. A medallion like the governors', in the colour of the capital with a second brass ring (`.face.chief`), because the colours of towns are for towns. The ring tells him apart, and a screen reader says "Chancellor". He is there without being pinned. Taken down, he is the first line of the list. A tap opens the conversation, a long press has the way to his city. Without one, there is nothing, and nothing invites to appoint one. His conversation looks like any other. In that of a governor, what he directed is a line with his face that opens, never a bubble: only the player's words have one.

**The capital** is his city, and a city like the others: the same walls and roofs, banner, border and panel, in a colour of its own that no town has (`CAPITAL_COLOR`), which is also that of his medallion. Only a star beside its name tells it apart, as in Civilization. It comes first in the row of towns.

### Advisors

A side stage. The governors stay the main thing.

- **Set apart by the frame.** The same faces, but a framed portrait with a brass edge on parchment (`.framed`), where a governor is a round medallion in the town's colour. An advisor never wears a town's colour. The frame is the same in the list, in a letter, in a decision and on the map.
- **In the list** they come after all governors, below a small title. With none, there is nothing.
- **On the map** a visit is the portrait with a magnifying glass, only while it runs. Several at one place overlap. It makes way for a town's banner. No other sign: a report of an advisor is a dot in the list, and all that is wrong with one is one call.
- **A report** begins with what one has to know before believing it: whether the visit went outside its bounds, in brass and with a sign, and what was not checked. Then the text, whole. Which commands ran is a line that opens.
- **Red** is only for a visit that did not happen, lessons that cannot be used, or an advisor that is not there, and each says what to do.
- **What an advisor has the app do** (send a visit, write a letter, change its lessons) is a line that opens, never a block of code.

### Research

- **A tile for each question**, with its sign: dashed for an idea, blue while somebody is on it, brass once there is a report, green when something was built from it. The words beside it say the same.
- **On a phone** from top to bottom, a branch for each subject, because sideways only one and a half questions fit. Where there is room, as in Civilization: lanes for subjects, months from left to right, what nobody has begun at the end.
- **A report** gives its main point in large letters, then a line for each part with its first words. Only what is opened is drawn.

### City states

Somebody else's, and that shows before anybody reads the name.

- **On the map** a round city, where the player's are angular: white stone, slate domes, gold on the towers, and a border in slate around its own tile and the ring next to it, drawn like that of a town. It stays that small, and the city smaller than a grown town. Its middle is a dome, a spire or steps, by its ID. White, slate #565470 and gold are its colours, never one of a town. The road to it is laid in white stone. The name stands on a white plate with a round seal that shows what it is.
- **Quiet.** The messenger, a sealed letter, walks once and is gone. An open question is one small line below the name, a new message a brass dot. Nothing about it is red.
- **On its page** what we wrote stands to the right, like a letter of the town. What came from there stands in the grey frame with the rail, like everything that a stranger wrote. There is no box to write in, only the button that leads to the governor.

### A decision

Everywhere the same component (`hud/decision.js`): in the inbox, on a page of its own and in the conversation. The panel of the map only has a line that leads there.

- **Order:** who asks, with face and town, and how long ago. The question, 20 px. Why, and what the agent suggests, in two or three sentences. Then one line in brass with "Details" and "Full card", at the same place on every kind of card. Then the choices, and below them what was said about it.
- **Details open in place,** and nothing above them moves. While they are in sight, their line stays at the top with the question above it, so closing them and "Answer" are one tap away. Closed from far down, the card stands again as it did before.
- **A link the player needs** stands right above the choices, 54 px high, with a brass edge instead of the ground of the choices: it opens a page and answers nothing. The site stands at its right, in every case. A code to type there stands below it.
- **What the player agrees to is never folded without a word.** Only the agent can say what are details, and code in them puts the choices below them. What is too long to read in passing (800 letters) and that nobody has parted has a page of its own, and its choices are only there, below its end. So is every long plan. Code breaks into lines and never scrolls sideways out of sight.
- **A text to copy** has its button right above the choices, without opening the details. "Copied" stands in the button itself, in the same room, for two seconds.
- **Pictures above the details** are the largest thing on a card: one at a time, with its number and name below, and the edge of the next one in sight. All have the room of the tallest, so nothing moves on the way.
- **A post:** a question about a picture stands below its caption and moves with it, so what he says is always next to what he sees. An option with a picture has it at its right edge: the picture opens, the words choose.
- **A spot:** a numbered brass dot, the same number on the picture and in the list below it. The room for its box is there before it opens, so the picture does not move under the finger. On a phone no keyboard comes up by itself: it would cover the picture, and he may want to speak.
- **Pictures in the details** stand side by side where there is room, with their name below, and no taller than half a phone. A tap shows them on all of the screen, another one as large as they are. The room for one is there before it is.
- **Written anew:** one line on a soft brass ground says when and what is new, and opens what stood there before. The new parts have the same ground. It is news, not an alarm. A card never changes its place.
- **Two arrows**, up and down, stand at the right of the card's last line, away from the choices. Thin and faint until one is tapped, then filled in brass. "Why?" beside them has its place all the time, so nothing moves when it comes and goes.
- **Comments** look like the conversation: the player in a bubble, the agent as text. "Comment or ask" is the quietest line of the card, below the choices, and its box says "Comment, not an answer".
- **Choices** are one block of lines, at least 54 px high and as wide as the text, so that either thumb reaches them. All look the same. The suggested one says so and is not bigger, or a hurried thumb would take it. The last line is for the player's own words. Putting it aside stands behind "Later".
- **After a tap nothing moves.** The chosen line keeps its place, the others fade, and the last line says what happens and how to undo it. A thin brass line runs out while it still can be undone. When that is over and nobody touches the page, the card folds away in a quarter of a second and the next one is there. Anything new goes to the end. After the last card, one brass button leads on to the first conversation with something new.
- **Red**, inside a decision, is only for an answer that did not arrive. The question itself is not an alarm.
- **History** is one tap from the inbox header. It shows who asked, what happened, and the newest decisions first, grouped by day. When nothing waits, the governors' faces say so.

From 760 px the list and the conversation stand side by side.

## Mist

The look that the player has chosen. It can be switched on in the menu, on each device, in light or dark, until it takes the place of the one above. What stands above about order, places, signs and behaviour holds for both.

- **Nothing has an edge.** No frames, no brass, no parchment, no engraved letters. A thing is told from the page by a soft ground (`--sunk`) and round ends. What floats on the map is white with one soft shadow.
- **What an agent says stands on the page,** as wide as the page is, up to 760 px. Only the player's words have a bubble (`--mine`).
- **One ink.** Buttons, dots, marks and what is chosen are ink, and lettering on them is the page. Red is still only for what waits for the player or went wrong. The only other colours are those of the towns: in the faces, and as a dot or a rounded square where today has a crest.
- **The page fades** where something scrolls below a bar, and the map fades into the panel of a town.
- **Choices** are pills with a letter each. The one that was taken is ink.
- **The big button** is a pill with the ring of the turn around its sign.
- **Lettering** is Hanken Grotesk in 400, 500 and 600.

## Palette

Deep sea #1f5f7a, shallows #3fa3a8, grass #7fa648, plains #c9b45c, desert #e6cf94, tundra #a3a88e, snow #eef2ef, forest #2f6a3a, jungle #1f7a4a, rock #8d8478, ivory #efe3c6, terracotta #c8553a, timber #8a5a34, brass #d8ab54, parchment #e8d9b5, ink #2b2a33, navy #10263b, calm #0c1d2e (the view with the governors). Town colours (`TOWN_COLORS` in `public/world.js`) belong to towns alone: borders, banners, flags, roof trim, and the pieces that came from them.
