# 0.21.3

- The focus outline for **Skip to content** fits within the viewport when you reach the link with Tab.

# 0.21.2

- Pressing Back twice in quick succession on a slow connection leads to the right page. The address changed, but the page in between stayed on the screen.
- When you scroll while Back is still loading a page and then go somewhere else, that page opens where you left it the next time.
- Quotes in search results and notifications show the words of the page. Links with parentheses in their address, stars in a calculation, "|" between words, code and lists in a quotation, and `1)`, `- [x]`, `\"` or `&amp;` came out with leftover or missing signs.
- An address in bold or struck words ends before their marks, also when Japanese follows, as in `**https://example.com/a**です`. After an address that Japanese follows at once, bold words and a second address work.
- History counts a section whose heading changed once, and names it by the new heading. It said "and 1 more section", under the old name.
- In a list, code after "-" and a tab, and a box whose title holds ">", can be written further left than their first line, like the other blocks. The article was refused.
- Code no longer has extra spaces at its left when its last line stands further left than its first one, or when spaces indent the block and tabs the code. A tab in the code of a list stays a tab.
- JavaScript code with `[name=${value}]` in a `css` template is shown as written. It had an extra line break.
- Long HTML or JavaScript code with many open `<script>` or `<style>` tags is shown without colors. Each visit of the post kept the server busy for up to 11 seconds.
- "Back" to an article opens the tab that was open, and leads to the same line in it. The first tab was open again. After a link to a heading in a tab, "Back" led to the heading. Within an article, "Back" after such a link opens the tab from before again.
- A link with the whole address of a heading in a closed tab opens that tab when it is on the same page. Nothing happened.
- When "Back" brings the search results back, you can scroll, press "Show more" or go through them with the arrow keys at once. You were moved to the old place when the list was complete.
- A notification that arrives while a page loads no longer clears what you are typing in the search field.
- When you opened two posts quickly on a slow connection, a comment that was kept from before could be posted twice. That no longer happens.
- A comment that arrives while you have already opened its post again appears there, and leaves the form. The form kept saying "Restored your unsent comment".
- After a restart of the browser, a kept comment no longer has an earlier text of itself at the end.
- "Change password", "Set password" and "Connect Google" lead to the sign-in page when your session ended while the page was open. The first two promised a code that never came, and the third blamed the Google account.
- A sign-in with Google may take ten minutes. After five it failed, although Google had let you in.
- When an app wants to use the REST API of a site with a site password, its page asks for that password first. The browser showed only `{"error":"site_password_required"}`.
- When the first administrator starts on the sign-in page of an AI app, the mail leads to the site, where the code works. It said to enter the code on the page that refuses it.
- When the connection breaks while you publish or update, the editor looks at the post and says whether it arrived. After a Save in that moment, it no longer says that your readers still see the older version when they have the new one.
- "Try again" and "Check again" after an Update never show your team a version that a co-editor saved meanwhile. The editor says first that there is a newer version to look at.
- When somebody moved a post to draft just after you published it, "Check again" says so, and "Publish" publishes it. The editor could say "Post published" for a post that stayed a draft.
- "Save" goes on after you close "Insert image" when a co-editor has saved a newer version meanwhile. It ended without a word, and nothing was saved. It also still says what happened before, for example that an Update failed or an image is missing.
- "Update" stays there for a newer version of a co-editor that comes at the same moment. The button said that your team already sees it.
- When you wrote more on another device, "Update" says to save your changes first. It spoke of a newer version.
- The editor says that a text is too long also when it has more than about 250,000 characters. It only said that the server refused it. When you shorten a text before that answer comes, the backups go on by themselves.
- A text that the server refuses is sent again after each pause of the backups. After a minute of typing, the editor sent all of it with every key.
- A post has the date on which your readers got it. The feed, the search and the post itself showed when its text was saved, which can be weeks before you publish it. AI apps get the same date.
- The link to a post that was moved to draft tells its author and co-editors that it is a draft, and leads to the editor. It said that the page does not exist. Everybody else still reads that.
- "Back" to a post with pictures leads to the line that you were reading, also after a longer visit somewhere else. The browser had forgotten the pictures by then, and you arrived much further down.
- The "Back" link of a post returns to your notifications when you came from there. After you saved a post to a collection, it returns to the list that you opened the post from. Both led to the team feed.
- On Android, the search finds posts while you type with any keyboard. With some, such as Samsung's, it waited for a space after each word.
- The Back button of Android closes the search. It left the page under it.
- In Safari before 26.2, going back and forward through a feed that you made longer leads to the place where you last were.

The runtime peer pin moves from `@takazudo/zfb` 10.1.0 to 10.2.0. Update `@takazudo/zfb`, `@takazudo/zfb-runtime` and `@takazudo/zfb-adapter-cloudflare` to 10.2.0 together with this runtime, then build the app again.

# 0.21.1

**Text is safer on phones, in Safari and on slow connections, and about 130 smaller faults are gone.**

## Writing and saving

- On Android phones, the next word no longer lands at the start of the line when you tap somewhere else, tap back at the end of the text and type at once.
- On Android phones, a backup waits for the end of the word that you are typing when another device has saved, and then goes on. It stopped with "This text keeps changing in another tab".
- On a slow connection, the editor no longer asks "Both texts changed the same part" about your own words. That happened when you typed or saved before the newer version of somebody else had arrived.
- When the connection breaks while a newer text comes in, the backup is tried again. It waited until you typed on. And after a lost connection, "Save" no longer says "Couldn't save" the first time when another device has changed the text meanwhile.
- "Undo" after you restored an older version always keeps what a co-editor has saved meanwhile. The next Save could remove it when the page was reloaded, or a backup was on its way, at that moment.
- On iPhones and in Safari, several lines that dictation or a keyboard inserts at once all arrive. Everything after the first line was lost when you had just typed something.
- In the preview of the editor, a link to a heading leads there, and a "Details" block that you opened stays open while you change its text.
- "Undo" after "Reset editor settings" goes away when you change a setting in the editor or in another tab. It took that change back too.
- When somebody else replaces most of a text while your image is uploading, what you type next still comes after the image.
- When you and somebody else change the same word, number or address, the editor asks which one to keep. It could mix both: 100, changed to 105 by one and to 200 by the other, became 205.
- When you and somebody else change the same amount, such as 3万5千円 or $100, the editor asks which one to keep. It could mix both into an amount that nobody wrote.
- "Recover draft" adds the text of another tab to the text in the editor, and asks when both changed the same part. It replaced the text that the tab had just recovered itself, and nothing could bring that back.
- A new draft that you delete while its first backup is on its way is gone. It came back in My posts.
- The autosave panel works in the maximized editor. "Back up now" and the pause ignored clicks and keys there.
- When you reload the page, the maximized editor stays maximized if it has text that isn't backed up yet.
- When you open the editor settings in a new post, "Back to editor" leads to the address of the post, which you can send to a co-editor. It led to one that only your browser understood.
- "Back" from the editor settings leads to your text also after you loaded the settings again. Only the address changed.
- On a slow connection, the editor keeps to the pause between two backups while you type. It sent one after the other, and "Save" waited until you stopped for a moment.
- "Save" no longer says "Couldn't save" when an input method already has the next word open. It saves after that word.
- A text that you deleted no longer comes back when an answer from the server was late and another device had changed the post meanwhile. On Android phones, backups go on by themselves after such a change.
- The editor no longer asks "Both texts changed the same part" about your own Save. That could happen when a backup was on its way while the Save ended.
- A Save that arrived in Git while its answer got lost is no longer given up when the connection is bad a second time. It was reported as "Not saved", and then saving stopped for that post.
- "Publish" after "Move to draft" always publishes. It could say "Post published" for a post that stayed a draft, when the connection was bad before.
- When you choose to stay on a page because a text isn't saved yet, the page no longer stays dark in older versions of Safari and Firefox.
- When the connection breaks while you publish or update, the editor says that the outcome isn't clear, and "Check again" finds out. It said that your readers still see the old version, which could be wrong.
- "Go back to the published version" asks you to save only when there is something to save. On the line between editor and preview, Alt with an arrow key goes back and forward in the browser, and a double click no longer selects a word.
- When you leave the editor by a link right after typing, "My posts" shows the post as you left it. An older post could have its title from before there, and a new one was missing. The link waits for the last backup, for two seconds at most. On iPhones and iPads, every link of the editor now asks before you leave a Save or a picture behind that is still on its way.
- Backups, "Save" and "Update" wait for about a fifth fewer answers of the database, so they are done sooner.

## Notation of articles

- A code block can start on the line of a list mark, as in "1. ```sh". The article was refused with "not closed", or the text after the list slid into the list. Lines of the code can also start further left than its first line, as after pasting it there.
- A title such as "Settings > Privacy" inside a block of the same kind no longer makes an article fail with "not closed".
- In a list of numbered sources, one with an address that isn't allowed, such as `[1]: http://…`, no longer breaks the links of all sources below it. Only the one line stays plain text.
- When lines of a notice or component in a list start too far left, as after pasting them there, the message names the first of them and says how far to indent. It only said that the block is "not closed". A code block without an end inside a notice is reported at its own line.
- A line of `~~~` as a decoration also works inside a notice or a component. The article was refused there.
- Long code without colors, such as a log, no longer takes the colors from the code blocks below it.
- A web address with Japanese right behind it also ends in the right place after "/" and ")", as in "https://example.com/を見る". The link took the words in and led nowhere. After "/", that works for "を", because other words can be part of the address.
- An address in angle brackets can begin with a capital letter, as phones write it: `<Https://example.com>`. At the start of a line, the text was refused with "Unknown component".

## Images

- An image whose label has a bracket or a backslash in it, such as "Q3 [draft]", can be copied from Images into a post. Its Markdown was broken.
- Pictures from Macs and design programs keep their colors. A PNG file with a color profile came out duller when it was small enough to be sent as it is.
- A PNG file with more rows of data than its size says can be added. It was refused with "This image cannot be read", although every other program opens it.
- Labels and folders of images can have joined emoji, as for a family, and Persian words. They were refused with "Use a short label and folder", and a file name lost the invisible joiner.
- When a picture can't be uploaded and "Save" was waiting for it, the editor says that it couldn't save, and offers to save without the picture. It stopped without a word, and the comment of that Save was lost.
- A picture whose file name has a backtick is shown when code follows it.
- An image can be deleted also when somebody else has it in a draft. It said "This image is used in a post or draft", and nobody could see where.
- Large photos no longer come out rough when you add them in Firefox. In other browsers they get a little finer too.
- Co-editors see the image of an AI companion also while the post is a draft.
- PNG files with a damaged extra part, such as a comment, can be added. A phone that is short of memory still sends a PNG file that fits as it is.
- An upload that fails halfway leaves no files in the storage. When the small copy of an image couldn't be made once, lists try it again instead of keeping the large file.
- A large PNG file can be added when the browser has too little memory to open it. It was refused with "This image cannot be read". Spaces around the name of an image folder no longer make a second folder.

## History and versions

- The History list on the page of a post says "Published" for each version that readers could see. It said "Draft" when a person had published it.
- History names the right part of a version without a comment. After a large rewrite it said that the title had changed too, and it took a line like `## step` in a code block for a heading.
- "Restore" in History works when your device also has text from another tab. The editor asks about that text first, and then the version comes. It didn't come at all.
- "Restore" in History waits for the end of the word that you are typing on an Android phone. It did nothing then.
- "Save" and Ctrl+S also save your text while you comment on an earlier version. They only added the comment.
- A comment on a version that starts with an invisible zero character no longer keeps the post from being saved.
- The ZIP file of a version says so when an image was already lost before the first copy to Git.
- The notes of a version can use all 1,200 characters when you edit them in History. Each line break counted twice.
- In History, a comparison of long texts scrolls in its own area. The whole page could be scrolled away below it. Line numbers from 1000 on stay on one line.
- In History, the pencil of a version no longer covers the end of a long name, or the arrow of the wide list.
- A version that was never published says "Draft" on its page. It said "Published" when readers saw another version of the post.
- In History, "Changes" of a version shows what that version changed also while you have unsaved text. It compared every version with your unsaved text, and called that the previous or the published version.
- History marks the published version, and shows what your unsaved text changes, also when adding a co-editor made the last version, as before 0.18.
- After a comment or a Save in the wide list of History, the list stays. And "Checking whether this was saved" goes away when you load the page again after the check.

## Reading and searching

- The number next to a star follows your click when the browser translates the page, for example into Japanese in Chrome. It kept the old number, and the next click counted on from there.
- The words around a match in the search results are shown without Markdown marks also below a decorative line of `~~~`, and below a code block that shows other code blocks.
- Search results and notifications also leave out the marks of `_words_`, `[words][1]`, `<https://…>` and `\*`.
- Search results and notifications quote words such as `List<String>` as they are. They left out the part in angle brackets.
- A click into the search field while the notifications are open leaves the field ready for typing. Only the first letter arrived there.
- After "Back" to an earlier search, the search field says what that page searched for. It kept the later words.
- In the search panel, "Show more" no longer mixes two orders when you have just chosen another one, and the heading fits the results when you go back to the words before. If you had to sign in first, "Back" repeats the search instead of showing an empty page.
- "Back" returns to the place in a long feed also when the page that you left was still scrolling. The feed came back with its first ten posts.
- The last theme that you choose in "Appearance" is saved when you leave the page at once. On a slow connection the one before it stayed.
- Somebody whose access was revoked has no profile, so the name on their posts no longer leads to "Not available".
- A link to a heading in a tab that isn't selected opens that tab. It did nothing before. Alt or Command with an arrow key goes back and forward in the browser also while a tab has the focus.
- "On this page" marks the section that you chose also at the end of a post. On a large screen it stayed on an earlier one, because the last sections can't reach the top of the window.
- Search finds words also in texts from PDF files and in file names from a Mac, where the marks of letters such as ガ or é are stored apart.
- The button "Create" of a new collection keeps its word when you point at it. The word took the color of the button and disappeared.
- When you start a search, the icons in the header stay in their place. They jumped up to 23 pixels to the side.
- On paper, a table that scrolls on the screen shows its other columns too, as far as they fit on the sheet. A draft from the editor and a version or comparison from History are printed completely, not only the part on the screen.
- In a very low window, the small panels of the editor can be scrolled. In high contrast themes, the fields of the editor show which one is active.
- Visitors of a public team can read on when the last post on their page has been deleted meanwhile. The feed said that it ends there.
- A message in the corner stays for as long as the pointer or the keyboard is on it. It closed as soon as one of the two went away, in the middle of reading or right before you pressed its button.
- Enter in the search field takes the author, the topic and the order that you chose along to the page of results. It showed all posts again.
- What you type into the search field while a page is still loading is searched. Nothing happened until the next key.
- After "Back" to a list of search results, the keyboard stays on the result that you had opened, also when you load the page again.
- When the server can't be reached, a star or "Mark as read" leaves the page as it is and says so. The browser's error page took its place.

## Comments and notifications

- When you comment on a co-editor's version in History, you no longer get a notification about it yourself.
- Co-editors get a notification when an AI app publishes a new version of a post.
- A comment that was refused because somebody else is signed in now isn't posted under that person's name when you press "Post comment" again. That could happen when it was sent before the page had loaded completely.
- A comment that you haven't sent yet is no longer lost when the same post is open in a second tab and you post another comment there.
- A notification that a post was moved to draft leads to the post again when it has been published since. It said that the post is a draft.
- A comment on a post can begin with an invisible zero character, as after pasting it. It ended on an error page.
- Without JavaScript, a comment that you send again after an error is posted once. It could appear twice.
- A comment that you haven't sent yet is no longer lost when you come back and start to type before the page has loaded completely. The new words come after it, and are kept from then on.
- Ctrl or Command with a click on "Unread" in the notifications menu opens a tab, as for other links. The number on the bell no longer goes up again when an older count arrives late.

## Signing in, accounts and the team

- After a cancelled or failed sign-in with Google, the next try still leads to the page that you wanted, for example the one that connects an AI app. It led to the feed.
- A sign-in page that stayed open while you signed in in another tab leads to its page when you load it again. It showed "Your account". Its buttons say who is signed in already, instead of "Google sign-in was not completed" or that the code is invalid.
- An introduction with line breaks can use all 400 characters. It was refused as too long, and the typed text was lost.
- When an account or a team could not be deleted, "Review form" leads back to that form. After a mistyped code for a new password, the page still knows who is signed in.
- After you deleted the team, the bell in another tab leads to the page that says so. It showed that page in its menu.
- When the account of an administrator couldn't be deleted because Git didn't answer, "Your account" still shows the members and says whether somebody else has to become an administrator first.
- The time after "Can resend at" on Invitations is no longer up to a minute too early, and the sign-in of an AI app says what to do when you forgot your password and the site also offers Google.
- With Google as the only way to sign in, an administrator who had never connected Google could take the role from the last one who had. Once their own session ended, nobody could manage the team any more. The role now stays until another administrator has connected Google.
- The right password no longer counts as a try, so a large office behind one address can sign in together. A new password also ends the wait after too many tries.
- The limit on tries of the site password also holds for a whole IPv6 network. The page for it keeps long addresses, and somebody who comes back from Google after the site password ran out is asked for it and then signed in. They saw an error text before.
- A form that you send after the site password ran out shows the password page, which says that nothing was saved. It showed a line of code.
- The sign-in page no longer says that a code is on its way when codes by email are turned off.
- The first sign-in with a password after a quiet time takes about half as long.
- When you sign in again in the same browser, "Your account" no longer counts the earlier session as another browser.
- A second click on "Step down" no longer shows "Not allowed", and one on "Delete account" no longer speaks of published posts that you never had.
- When your account can't be deleted because no administrator who stays could sign in again, the page still has "Delete account" and leads to it.
- When a display name is refused, the form keeps it, and also the introduction typed beside it.
- After a mistyped code, the page names a way that exists: to ask for a new code for your password, or for a new invitation when members don't sign in with codes.
- When you delete your account and keep a shared draft for the team, the last page no longer speaks of published posts.

## AI apps

- AI apps that follow the sign-in standard strictly can connect. They refused the site's answer, which names the site without announcing it.
- When an AI app repeats its request for a new article at the wrong moment, only one article comes of it. A second, unfinished one could stay behind.
- Texts that an AI app sends with the line breaks of Windows no longer show up as changed in every line, in the editor ("Your unsaved changes are back") and in History.
- An AI app can have a Persian name with invisible joiners. A name that shows nothing is refused.
- When an AI app changes two posts at the same moment and calls both changes the same, both can still be saved. The second post could never be saved again, by nobody. Such a post now gets its version by itself.
- When you connect an AI app to a site with a site password, and your session ends while you choose the permissions, the page asks you to sign in again. It led to the site password. After too many attempts, the field for your code stays, and a sign-in form that another tab still shows leads to the permissions.
- **Connected apps** opens, and members can revoke access there, also while the list of AI apps in the settings of the site has a mistake.
- The permission to publish says that an AI app's articles also reach visitors when the team is public.
- The writing guide for AI apps no longer lists `:::code-group` among the blocks with a title, which was refused. And the search tool says how many words and characters it takes.

## For operators

- When a comment can't be stored because of a fault, the log of the Worker says why.
- After an operator had brought the texts of old versions back from Git, every backup while typing still read all versions in the database, until somebody removed the wish by hand. On Cloudflare's free plan that can use up the daily limit, and then the site doesn't work until midnight UTC. The wish now ends by itself. When Git gives nothing back, the next try is after 15 minutes instead of after every backup.
- **Try again** in Team settings reaches every post with a problem. It always took the same five, so posts that can't be read kept the others waiting. Two administrators who press it at the same moment no longer undo each other's work, and a post whose Git repository was deleted by hand can be saved again.
- **Try again** no longer gives such versions up when Git doesn't find one of them for a moment, or when there are more than 1,000. It also no longer starts new Git repositories when the Cloudflare account has no room left.
- When Google sign-in fails for a technical reason, the log says so.
- When Git stops answering while lost versions come back, Team settings keeps saying that versions are missing. It said that all of them were there after the first one.
- Team settings no longer keeps saying "Cloudflare Artifacts didn’t answer" about a post whose versions are all in Git.
- When the database fails during a sign-in, a sign-out or the way back from Google, the log says why.
- The guide says how to bring back all versions that only Git has after the database was restored to an earlier point. Its last step named a button that wasn't there, because the app only notices missing versions when somebody saves the post. **Try again** in Team settings now goes through up to 100 posts at once.

**Upgrade from 0.21.0:** update the runtime and build the app again. There is no migration.

# 0.21.0

**Delete and rename what you made, stay signed in for 30 days, and store photos about ten times smaller.**

- Delete your own posts and drafts, in My posts or in the "…" menu of the editor. A question first says what goes with the post. Co-editors can't delete it.
- Delete your own comments. Administrators can delete any comment.
- Rename and delete your collections, on the page of the collection. The posts in it stay.
- You stay signed in until 30 days after your last visit, instead of eight hours. "Your account" says in how many browsers you are signed in, and can sign out all the others.
- New photos are stored as JPEG and are about ten times smaller, so posts with photos load faster. Screenshots of text and pictures with transparency stay PNG.
- AI apps can read and list the drafts they created, with the changes that people saved in them, and can update them without losing the pictures. This also applies to apps that are connected already. In ChatGPT, choose Refresh in the settings of the connection to get the new tool.
- Dialogs open in Safari before 26.2, Firefox before 144 and Chrome before 135 too. Until now nobody could edit a profile, invite somebody or delete anything there.
- When a save fails, the editor says whether your text is kept on this device or only on the page. A browser that can't store anything asks before an unsent comment is lost.
- When a post is deleted or no longer shared while you write in it, the editor says that you should copy your text, and the browser asks before you leave. It said that the text is kept on this device, where you could not open it any more. When you have access again, the open editor goes on.
- When a text has an image of somebody else, for example copied from their post, the editor says that this image is the reason why it can't be saved. It said "Access lost".
- "Delete" under Images no longer ends on an error page that only says "in-use". That happened with an image that was already gone, for example in a second tab, and with an image in a draft whose Markdown is unfinished, which was listed as "Not used". If the storage can't delete the file at that moment, it is deleted later.
- Images that you delete one after the other keep their lines until the next visit. The list moved up as soon as the first one was gone, so the next press could delete another image than you meant. Under "Starred", a post keeps its place too when you take its star away.
- "Mark as read" on a notification keeps your place in the list. The list went back to its top each time, and a quick press on the next one could open another post.
- A browser that hides canvas data from pages stored noise instead of a photo. It now says why it can't convert the picture.
- On a public team, links to posts and to the feed that members copy from the address bar open for guests too. They asked guests to sign in.
- A heading called "Comments", "Timeline" or "Answer" is no longer mixed up with a part of the page. The link to the comments led to that heading, "Timeline" was missing in History on phones, and "Answer" was not printed.
- "What changed" in History could take many seconds on Cloudflare after a long post was rewritten. Now it takes less than half a second.
- History underlines links and shows large headings as large as in the post. In high contrast themes, switches show whether they are on. A printed page no longer ends with a heading. On phones, "99+" on the bell no longer covers the next icon.
- Pages, backups while typing and AI apps read far fewer database rows. On Cloudflare's free plan a team of ten with 300 posts used up the daily limit with about 80 visits, and the site then failed until midnight UTC. Now that takes about 580.
- After a post or an account was deleted, every backup while typing asked Cloudflare again to delete its Git repositories, for an hour. That could use up the 1,000 operations a day of the free plan, and then nobody could save until midnight UTC. Now it asks twice for each deleted post.
- After "Back up now" or another click in it, the autosave panel can be closed with Escape.
- On a slow connection, a title, topic or summary typed right after the editor opened vanished when the rest of the editor had loaded. In a comment, what you typed from that moment on was lost.
- A picture is no longer lost when you write on in the same place, or add the next one there, before it has arrived. It goes where you pasted it, and your words come after it. When a picture fails, the message about it stays while you type.
- On Android phones, words stay as you type them when a picture or the text of another device arrives meanwhile. They got wrong letters, and a word or the picture could vanish.
- A picture dropped beside the text, for example on the preview, lands at the cursor. The browser opened it instead, in Firefox and Safari in place of the editor.
- "Bold" and "Italic" work on a line that was selected with a triple click. They left the asterisks visible in the post, and "List" added an empty bullet.
- In Safari, the keyboard can scroll a long version in History, as in other browsers.
- "Update" in a page that was still open when somebody moved the post to draft no longer puts it back on the feed. The editor says that it is a draft now, and you decide.
- "Update", "Move to draft" and "Delete draft" work when you did the same on another device a moment before. The editor said that somebody else had changed the post, or that you had lost access.
- A comment on a saved version isn't lost when it can't be sent. The message stays with "Try again", and if your session had ended, the comment is added when you have signed in again.
- Somebody who pressed Save, Publish or "Post comment" and closed the page a moment later cut it off without a word. The text was kept, but nothing was saved, published or posted. Now the browser asks before the page is left, and what was already sent is finished even when the page is closed.
- "Save" is no longer ignored when you press it again during a save or an update, or press Ctrl+S while an input method still converts a word. It saves what you typed meanwhile, or after the word. "Try again" after a failed update did nothing when you had typed more. Now it says that you have to save first.
- A comment that you type for a version is no longer lost when you press "Save" in the bar instead of Enter, or when a Save that waited for a picture goes through in the meantime.
- "Co-editors" opens on a new post as soon as something is written, and while a picture is uploaded. Until the first backup, up to ten seconds after typing, it said "Write something first."
- Somebody who posted a comment and went on to another page at once found it in the box again, as unsent. Posting it again made a second one.
- Every post that opened in the same tab left a copy of the comment editor in the browser's memory. After 80 posts that was 60 MB.
- When a browser translates the page, code stays as it is. It was translated too, and "Copy" copied that.
- After you post the first or second comment, the line under the title no longer says "1 comments" or "2 comment".
- A topic that an AI app sends with a blank at its end is no longer a second topic with the same name.
- Text that you select and copy from a post no longer has the word "Copy" of the button beside code in it. Lines copied from "What changed" come without line numbers and signs.
- Text keeps its size when you turn an iPhone sideways. Safari enlarged long texts, but not the rest of the page.
- A sign-in code that you type by hand on a phone works. Phones write the first letter as a capital, so every third code was refused as invalid. Blanks and full-width characters in it don't matter either.
- A double click on "Continue" signs you in. It used the sign-in code up and then said that the code is invalid. A double click on "Create" makes one collection, not two.
- A double click on a button that opens or closes a dialog no longer presses what lies under it. Two quick taps on a phone could revoke somebody's access without the question, and a double click on "Done" could open the post behind the dialog.
- Links to the site with http lead to https. They showed an empty page with an error (403), unless the Cloudflare zone redirects them. Some chat apps make such a link when somebody types only the address.
- The Cloudflare guide says why a team should take the Workers Paid plan. On the free one, mail only reaches addresses that are verified in your account.

**Upgrade from 0.20:** apply migration 0020 (combined up/down SHA-256 `241904947fac288379be5d6cb89c6058adc76f8b1ee426a3613e2a45045dad85`), then deploy the app. The migration only adds indexes, so the site works in between, and going back to 0.20 needs no down migration. To go back further, apply the down migration 0020 first. In 0.20, guests don't see pictures that were stored as JPEG. Members do.

In `/server`:

- `upload` of `memberMedia` stores a JPEG as a JPEG when its small copy comes as the fifth argument. Without one it needs your own decoder, as before, and is stored as a PNG.
- `read` of `agentArticles` returns an article of the same app as it was last saved, and the new `ownDrafts` lists those that nobody published yet.
- A custom `account` view gets `sessions`, the number of browsers in which the member is signed in, and can offer the action `logout-elsewhere`.

# 0.20.0

**Pictures load much faster, old text can leave the database, and many small defects are gone.**

- The browser keeps pictures and only asks whether you may still see them. The image lists load small copies, pictures further down a post load when you come near them, and new photos take about a third less space.
- "Back" on a post returns to the page you opened it from, at your place. A star, "Share with team" and "Delete" under Images keep your place too, and so does going back to a long feed.

**Writing**

- When two devices changed the same part of a post, the text of one of them can no longer be replaced without a question. That happened after a reload while the question was open, or after "Cancel" and a save.
- The editor no longer freezes when you scroll away from the cursor in a long post and type, and the editor settings no longer freeze when somebody else changes the same post.
- A co-editor can save again after somebody else saved first, and a refused text can be corrected and saved.
- Text from Word and cells from Excel are pasted as text, not as a picture. Text and pictures added after a picture land below it, and Save waits for the upload.
- A picture that only a draft uses is no longer offered for deletion.
- A blank typed at the end of a topic no longer makes a second topic.
- In Safari before 27 the preview stays where it is when you write above it.

**Reading**

- Search also finds posts when the words are typed in full-width letters or half-width kana.
- Links to a comment and the keyboard focus are no longer hidden under the header. iPhones and iPads don't zoom in any more when you tap into a field.
- Posts can be printed without the header, buttons and menus. With a high contrast theme you can see which page or filter is chosen.
- A post with more than 500 comments shows the newest ones and leads to the older ones.
- Star works on the team's top page. The number on the bell is readable from ten notifications on, and notifications show the words of a comment without Markdown marks.
- An empty feed or collection says how to get a first post.

**Accounts and connected apps**

- After allowing an AI app, there are five minutes to return to it, and the page says so.
- After a wrong password the email address stays in the form. A link from an invitation says so when somebody is signed in already.
- A comment is never posted under the name of somebody who signed in later. Names need a visible character.

**For operators**

- The database can be made smaller: count and delete autosaves from before 0.19, and remove the text of old versions that Git has. Nothing happens by itself, and the texts can be brought back from Git. Setup has the commands.
- History reads a removed text from Git, and says so when Git doesn't answer.
- Setup explains how to back up and restore the database, the images and the Git repositories together.
- The log says what keeps a site from being ready, which entry of `AGENT_CLIENTS` is wrong, and what Google answered when a sign-in fails.
- Pictures in a page answer with `Cache-Control: private, no-cache` and an `ETag` instead of `no-store`. A proxy in front has to keep these headers and `Vary`.

**Upgrade from 0.19:** apply migration 0019 (combined up/down SHA-256 `13eb78352ab1f8e329e6c2cdfa6ac228136d366d2a09253b7054e7e79c7715b3`), then deploy the app right after it. It drops the unused table `tp_git_intents`. To go back, bring removed texts back from Git first; the down migration refuses to run before that.

A project made before 0.18.0 also needs the `local.mjs` and `cloudflare.config.ts` of a newly generated one. The old `local.mjs` refuses the bindings that saving needs.

In `/server`:

- `read()` of an old version and `snapshotOf()` throw an `ArticleError` with the code `unread` when Git has the text and doesn't answer.
- `comments(id, part)` of `memberLifecycle` returns the newest 500 comments, and part 2 the 500 before them.
- `get(id, "small")` of `memberMedia` returns the small copy of a picture.
- A custom `account` view gets `email`, the address typed with a wrong password, to keep it in the form.

# 0.19.0

**Save is one click, and a saved version is a commit in Git.** The database no longer decides what is saved; Cloudflare Artifacts does. Without its bindings nothing can be saved.

- Save, Ctrl/Cmd+S and `:w` save at once. A comment is optional, and can be added or changed later.
- Update is off while anything is unsaved, and shows the newest version to readers without asking first. Short messages say what was saved or updated.
- The "…" menu has "Discard autosaved changes" and "Go back to the published version", both with Undo.
- Everybody has their own unsaved text. If somebody else saved first, both texts are combined when you save, and only edits of the same part ask what to keep.
- History lists versions with what changed in each, instead of autosaves. Backups of your typing are deleted once a Save contains them.
- A small cloud shows whether your text is backed up. Nothing on the page moves while it works.
- If the database is restored to an earlier point, administrators can bring back newer versions from Git in Team settings.

**Other changes**

- Administrators can take care of posts that a deleted account left behind. Such a post, once published, has "Edit" and "Delete" for them. "Edit" makes the administrator a co-editor, who can also move the post to draft.
- When your session ends while you write, the editor keeps the text and goes on after you sign in again. The preview no longer slows typing down.
- Times are shown in your own time zone. Pages keep it in a new cookie, `tp-zone`, which holds nothing else. Mention it if your site lists its cookies.
- History says who can read each version. Every page has its own title, and links to posts that anyone can read show a preview.
- The feed names the chosen topic. "Save to collection" shows where a post already is, and a collection made inside a post holds that post.
- Every place has one name: "Your account", "Connected apps", "Images and AI companions" and "Search posts". Signing in leads back to the page you were reading.
- Asking for a sign-in code takes about two seconds for every address, and an address gets at most three unused codes in an hour.

Migration 0018 is required. Apply it, then deploy the app right away: the earlier app can't back up typing after it. A draft that several people shared goes to the member who edited it last. Versions that aren't copied to Git yet don't stop the upgrade.

REST and MCP writes can answer 503 `checking` (send the same request again), `unsaved` or `setup` (the Artifacts bindings are missing), and 409 `stopped`. Co-editors are notified about versions with a comment.

In `/server`:

- `checkpoint()` of `memberLifecycle` needs no name, and `publish()` takes `{ head, key }` and needs a saved version. `annotate()` and `discard()` are new.
- `restore()` is gone from `memberLifecycle` and `memberArticles`.
- A `TimelineEntry` has the kind `version` instead of `checkpoint` and `save`, `comment` instead of `label`, and the new `edits`. `save` and `published` are gone, and `compare` no longer takes `{ save }`.
- A custom `account` view gets `times`, which writes times in the reader's zone.

# 0.18.0

**An Artifacts namespace is now needed.** Every saved version is copied to a private Git repository in Cloudflare Artifacts, one per post. Before you deploy, choose a namespace for each environment, add the bindings `ARTIFACTS` and `ARTIFACTS_NAMESPACE`, and give the deploying credential the right to write to Artifacts. Without them `/ready` answers 503. See "Saved versions in Git" in docs/setup.md.

- All posts are covered, with every version since their beginning. Copying runs in the background while people use the site, and editing never waits for it. The database is still the source of truth.
- Team settings shows how many versions are copied, and reports a copy that failed or differs.
- The switch for Git history on the History page is gone. A post that already had a repository gets a new, complete one; the old one stays as it is.
- Changing who may edit a post no longer adds a version, and works before the first Save.

Migration 0017 is required. Apply it, then deploy the app. Replace `pages/index.tsx` with `routeSource("home")` and add `pages/git.tsx` with `gitRouteSource`; `npm run routes:check` compares both. `@takazudo/zudo-artifacts-store` is a dependency of the runtime now, so remove it from the host's own. `share()` of `memberArticles` takes the `sharing` number of `editors()` instead of the version, and returns `{ id, sharing }`. `editors()` returns `head` in place of `version`.

Timeline entries have no `git` field, and the type `GitStatus` is gone from `/server`. `/delivery` no longer exports `gitDeliveryStore`, `gitDestinations` and `gitSnapshots`, and `deliverGitHistory` returns `{ posts, problems }`.

# 0.17.0

Members and administrators can leave without asking anybody, and an administrator can delete the whole team.

- The only administrator can hand the role to a member in one step with "Transfer admin", in the member list and under Team settings → Administration. When there is another administrator, the button is "Step down as admin".
- The member list shows each role as a label and marks your own row. You can no longer revoke your own access there.
- Members can delete their own account at the end of Personal settings. Name, address, sign-in, drafts, stars, collections and connected apps go at once. Published posts stay with "Former member" as the author, or go too. The only administrator has to hand over the role first.
- Administrators can delete the whole team in Team settings. The site closes at once. For 7 days an administrator can sign in and reopen it as it was; after that the next visit erases everything, and whoever runs the server can set up a new team. See "Deleting the team" in docs/setup.md.
- The Starred page has its own heading with the number of posts you starred, instead of the team's logo and name. Before the first star it says how to add one.
- Pages end with a footer: links to the pages you can open, the documentation and the license. It stays at the bottom of the window on short pages. The editor, editor settings, post history and sign-in page have none.
- The outline that marks the focused item in the left menu is no longer cut off at the sides.

Migrations 0015 and 0016 are required. A custom `account` view gets `people`, `roleChanged`, `leaving` and `reopened`, and the actions `transfer`, `leave` and `close`. `siteGate` also closes custom host pages while the team is deleted, so wrap them in it even without a site password.

# 0.16.0

Administrators choose how members sign in, and the sign-in page is easier to read.

- Team settings has "Sign-in" with a switch for Google, passwords and email codes. The sign-in page offers only what is on. At least one method that works always stays on.
- Passwords are new and off at first. Members set their own with an emailed code, on the sign-in page or in Personal settings. Repeated wrong tries have to wait.
- Members with a Gmail or Google Workspace address sign in with Google right away. Connecting it in Personal settings first is needed only for other addresses.
- The sign-in page asks for one thing at a time. The field for a code shows after a code was sent, from the link in an email, or under "I have a code".

Migration 0014 is required. The app that uses it keeps the methods an installation had before. A custom `account` view gets `methods`, `step`, `hasPassword` and `setup`, and works unchanged while passwords are off and email codes on. The Worker needs the `nodejs_compat` flag, which generated apps already have.

# 0.15.0

No migration is needed. Update the runtime and build the app again.

Administrators confirm before they revoke access or give or take admin rights: the dialog says who it is about, what changes and what stays. A new "Revoked" list under Manage members restores access. The person returns as a member and signs in again; earlier sessions and connected apps stay ended. A custom `account` view gets the list as `revoked` on `/account?section=revoked` and restores with the action `restore`.

A wrong address or a failed request shows a page that says what happened instead of an empty one. When the server fails, the page has a reference, and the Worker log has one line with the same reference, the route and the kind of error, without addresses, emails, codes or article text. API and MCP clients get the same answers as before.

Browsers keep the app's scripts, stylesheets and font instead of loading them with every page. Their addresses change with their content, so a new version still shows at once. `/team.css` stays where it is, and hosts need no change.

Pages open faster for signed-in members. A page waits for the database four to six times in a row, where the feed waited 24 times and a post 33 times.

The package now lists its migrations: `import { migrations } from "@takazudo/zudo-team-posts/migrations"` gives each `id`, `up` and `down` file and `checksum` in order. A host that applies this list needs no edit when a later version adds a migration. A host with its own list keeps working and adds new entries by hand as before.

Smaller changes to the settings pages:

- Team settings shows Slack notifications only on the local test host, because nothing is delivered to Slack yet.
- "Turn off public reading" is a plain button of normal width, and the links back to Team settings and Personal settings look the same.
- Connections shows times like the rest of the app, such as "5m ago" or "Jan 23".
- "Load automatically" is hidden when there is nothing more to load, and long choices in the editor settings are no longer cut off on phones.

# 0.14.0

Invitation emails are designed, written in English or Japanese, and shown exactly before they are sent.

- The invite dialog asks for the email's language and shows the subject, the formatted email and its plain text version as the recipient will get them. Only the one-time code is replaced by dots. The language starts with the one used last, or the browser's.
- The email says who invites, to what site and as what role, with a button that fills the code in. Sign-in and first-administrator emails have the same design and follow the language of the browser that asks.
- The Invitations list has "View email" for each email sent from now on, and says when an invitation stopped working because its sender is no longer an administrator.
- An invitation now works for 7 days. Sign-in and first-administrator codes still work for 15 minutes.

Migration 0013 is required. The app now posts `subject`, `text` and `html` to the mail Worker next to `email`, `code` and `origin`. A mail Worker that accepts only the old three fields refuses every email, so update and deploy it before the app, as described in the setup guide. Keep it accepting both forms, so that the app can be rolled back. Then build the app again.

# 0.13.0

Lists of posts use the space of a big screen.

- The feed, starred posts, profiles, collections, search results and the search panel grow to 1800px instead of 1010px (1440px for the panel). The cards layout shows up to five cards in a row. Blog and compact rows use the full width.
- One or two cards keep their normal width instead of stretching across the row.
- Articles, settings, My posts, notifications and Assets keep their widths.

No migration is needed. Update the runtime and build the app again, so its compiled stylesheet includes the new rules.

# 0.12.0

Themes now bring their backgrounds and fonts, and are chosen in a panel at the side.

- 21 of the 33 themes draw zudo-doc's pattern or gradient behind the page. Posts, forms, tables and dialogs stay on a plain surface. There is no pattern in print, with forced colors or on the site password page.
- Every theme except Graphite uses its own heading and text fonts. A browser downloads only those of the theme that is on. They cover Latin letters; Japanese text keeps the reader's own fonts.
- The Theme button is now called Appearance and opens a side panel with the color mode, previous and next, a filter, Reset and Done. Choices are saved as before.
- Dialogs have square corners.
- Graphite, the built-in look, has not changed.

No migration is needed. Update the runtime and build the app again. The compiled stylesheet names the fonts as `/team-fonts/*.woff2`, so an existing host also copies the package's `team-fonts` folder to `public/team-fonts`, as described under Themes in the setup guide. Without it, themes use fallback fonts.

# 0.11.0

Typing in the header search now shows results at once, in a large panel under the header.

- The panel has author, topic and sort controls, the feed's cards, blog and compact layouts, and a short quote when only the body matches. It works for members and guests, with the keyboard and on phones. Back returns to the same results. Enter still opens a page of results that can be shared. Without scripting, the field works as before.
- A search finds posts that contain every word, in any order. Before, the exact phrase had to match. This also applies to the `search` tool and the REST endpoint of AI clients.
- Your account, connected apps and refusal pages now have the same header and navigation as every other page. The Assets pages and several buttons were tidied.
- The name is shown as "zudo-team-posts" instead of "Team Posts" in pages, titles, messages and texts for AI clients. Package names, addresses, stored preferences, HTTP headers and exported Git history are unchanged.

No migration is needed. Update the runtime and build the app again, so its compiled stylesheet includes the new rules.

# 0.10.0

An AI connection now works for 30 days after a member approves it. Before, it stopped after 15 minutes and the app had to be connected again.

- Access tokens still last 15 minutes. `/oauth/token` also returns a refresh token and accepts `grant_type=refresh_token`, so clients such as ChatGPT can renew access by themselves. Discovery advertises this and the `offline_access` scope.
- A refresh token works once. Using an old one again later ends the connection.
- The 30 days start at approval and are not extended by use. The consent page and Connections show this. Revoking a connection or a member stops access at once.
- Connections approved before the upgrade can't renew. Connect the app once more.

Migration 0012 is required. It adds columns to `tp_connections`. Back up the database and apply it before the new runtime. Until 0012 is applied, `GET /ready` returns 503.

# 0.9.0

The built-in look is now zudo-doc's Graphite, and the app has a theme picker.

- Graphite replaces the Classic colors of 0.7.0: gray surfaces, softer contrast in dark mode and quieter borders. A host that sets `--zd-*` variables keeps its own colors.
- The Theme button in the header offers 33 zudo-doc themes and a light, dark or system color mode. Visitors' choices stay in their browser. A member's choice is saved on the account and applies on every device. Members can also change it under Personal settings, without scripting. Addresses never contain it.
- Classic is no longer in the list of themes.
- The color contrast of every theme is checked in both modes, and state colors, diff rows, tags and notices were adjusted where they were hard to read.

Migration 0011 is required. It adds one column to `tp_members`. Back up the database, apply it before the new runtime, then build the app again so its compiled stylesheet includes the themes. Until 0011 is applied, `GET /ready` returns 503.

# 0.8.0

The editor accepts JPEG and WebP as well as PNG, and large images are shrunk in the browser instead of being refused.

- Paste, drop and Insert image take files up to 30 MiB. An image over 2 megapixels, or whose PNG is over 5 MiB, is scaled down before the upload, and the editor shows the new size. The camera's rotation and transparency are kept.
- The Assets page and companion images follow the same rule, so large PNGs work there too.
- PNGs with a palette, gray tones, 16 bits or interlacing are converted instead of refused.
- A refused file says why: an unsupported format, over 30 MiB or unreadable.
- Converted PNGs over about 4.2 MB no longer fail with "Invalid PNG data".

Images are still stored as PNG, up to 2 megapixels. Without JavaScript the forms accept only a PNG within the server's limits, as before.

No migration or configuration change is needed.

# 0.7.0

Articles and comments accept full Markdown and a small set of components. The notation is documented at https://zudo-team-posts.zudolab.dev/notation.html.

- Nested and task lists, tables, quotes and links are laid out like zudo-doc pages, in light and dark and on phones. Code blocks have colors, a caption from `title="…"` and a copy button.
- Notices (`:::note[Title]` or `<Note title="…">`, also tip, info, warning, danger and caution), `Details`, `Tabs` and `CodeGroup` hold Markdown.
- The writer has bold, italic and list buttons and a link to the notation page.

AI clients learn this notation when they connect. MCP sends short instructions, and the new `authoring_guide` tool and `GET /api/v1/authoring_guide` return the full guide with examples. Tools and parameters have fuller descriptions, and a refused article names the line and the fix. Clients keep the tool list they loaded: refresh the connection in the client (in ChatGPT, in the settings of the connected app) and start a new chat to see the change.

The built-in colors are now zudo-doc's defaults: warm neutrals with an orange accent instead of blue. A theme that sets `--zd-*` variables is unaffected.

`parseArticle` returns a new block shape. Code that reads its `blocks` needs a change, described in the article contract. Saved articles keep their heading links; one that no longer parses is shown as written.

The Worker grows by about 0.35 MB gzip. No migration or configuration change is needed. Build the app again, so its compiled stylesheet includes the new rules.

# 0.6.3

The runtime peer pin moves from `@takazudo/zfb` 10.0.1 to 10.1.0. Update `@takazudo/zfb`, `@takazudo/zfb-runtime` and `@takazudo/zfb-adapter-cloudflare` to 10.1.0 together with this runtime, then build the app again.

There is no change to pages, routes, configuration or migrations.

# 0.6.2

The feed layout (cards, blog or compact) is remembered on the device and no longer appears in the address. Opening the feed keeps the plain address and loads it once, already in the chosen layout. Changing the layout asks the server for nothing. A `layout` parameter in an old feed address is ignored and removed.

Sort, filters, topic and search still appear in the address once chosen, so those links can be shared. The sort order is no longer remembered between visits: the feed opens with the latest posts first. Without JavaScript the feed uses the blog layout and has no layout control.

No migration or configuration change is needed.

# 0.6.1

Only the part of a page that changes is animated. Switching the feed's tabs, order or layout, or searching, moves the posts and leaves the introduction, title and tabs still. The same goes for Starred, profiles, collections, My posts, notifications and post history. The dark loading cover still covers the whole window.

The control you used keeps the keyboard focus and its place on the screen, and the history timeline keeps its scroll position. Going back past a changed feed layout no longer reloads the page.

No migration or configuration change is needed. Build the app again, so its compiled stylesheet includes the new rules.

# 0.6.0

Moving between the feed, articles and other reader pages keeps the header and navigation still and animates only the content that changes. When a page takes longer than a moment to load, a dark cover with a spinner fills the window until it is ready. This works the same for members and for signed-out visitors of a public team, on phones and desktops. With reduced motion, pages change without animation.

Opening an article from the feed no longer loads the page twice, and links to the account page and the writer open directly.

Member reader pages now share one Content-Security-Policy: each allows the pinned comment script and `style-src-elem 'self' 'unsafe-inline'`, which article pages already had. The guest policy adds the hash of the pinned navigation script, and `/?view=navigation` answers signed-out visitors, behind the site password when it is on. No migration or configuration change is needed.

# 0.5.0

`/` is the team feed. The former welcome page is gone; a custom `home` view still replaces it.

Public reading is now one setting for the whole team. When it is on, signed-out visitors get the same feed and article pages as members at `/`, with every published post and its author name and topic, and without account, writing or settings links. The step that made single articles public is removed. When it is off, signed-out visitors see only a sign-in page or a generic Not found page.

Migration 0010 is required. If public reading was on and a published post had not been made public, the migration turns public reading off, so upgrading opens nothing by itself; an administrator can turn it on again in Team settings. Apply the migration just before deploying this version: the previous runtime answers `/public` with 503 after it. Public article links from earlier versions stop working.

# 0.4.2

No runtime change. This version accompanies create-zudo-team-posts 0.4.2, because both packages always share one version.

# 0.4.1

The post and comment editors are explicit Tab stops, so keyboard users can reach and scroll them in every browser, including Safari.

History says when the site can't copy an opted-in post to Git, and that every version is kept until it can.

# 0.4.0

MCP clients connect to a site behind the password gate with OAuth alone. With `SITE_GATE=password`, `/api/mcp`, its two discovery documents, `/oauth/authorize` for the MCP resource and `POST /oauth/token` answer without a site pass. `/api/mcp` still requires a valid MCP token and scope on every call. Pages, images, static files, REST and its OAuth resource, and `/connections` stay behind the password. Installations with the gate on need no configuration change; an MCP client works only once it is registered in `AGENT_CLIENTS`.

`/oauth/authorize` now lets a signed-out member sign in and return to consent. Without a site pass the page itself takes an email code from an existing member, limited by `SITE_GATE_LIMIT`. Otherwise the browser goes to Your account and back. Non-HTML requests still get 401.

`siteGate` accepts an optional fourth argument for this flow. Calls with three arguments behave as before.

The runtime depends on `diff` 9.0.0.

HTML pages emit the adaptive `/favicon.svg` icon and Open Graph tags for `/img/social-card.png` (`twitter:card=summary_large_image`, `og:site_name`). Hosts ship those files from `public/`. With the password gate on, `/favicon.svg` is served without a pass so the gate page can show the icon.

# 0.3.1

`routeSource("home", { gitHistory: true })` and `gitRouteSource` give the exact `pages/index.tsx` and `pages/git.tsx` a host copies to turn on Git history, so the generated route check accepts them. In 0.3.0 the documented wrapper failed `npm run routes:check`.

# 0.3.0

Optional Git checkpoint history. Migration 0009 records a delivery intent for each saved checkpoint of an opted-in post, and the optional `./delivery` entry delivers it to a private Cloudflare Artifacts repository through the optional peer `@takazudo/zudo-artifacts-store` ^0.1.0. Owners turn it on, pause, resume and retry from History. Owners and co-editors get read tokens and per-version ZIP export. Autosaves never push, and posts that are not opted in record nothing.

# 0.2.0

Supersedes the unpublished 0.1.0 candidate.

The runtime peer pin moves from `@takazudo/zfb` 9.1.0 to 10.0.1. Rebuild hosts after the upgrade. ZFB 10 writes static output under decoded UTF-8 paths.

The runtime depends on `better-auth` 1.7.31.

Optional site password gate (`SITE_GATE=password` with the `SITE_PASSWORD` secret, `SITE_ASSETS` and `SITE_GATE_LIMIT`). The gate runs before every route and static file, grants entry only, fails closed when misconfigured and stays off when `SITE_GATE` is unset. A catch-all route lets the runtime serve unclaimed static files behind the gate; with the gate off it answers a bare 404 as before.

Fixes: HEAD answers like GET without a body, `GET /oauth/token` returns 405 with `Allow: POST`, and REST/MCP check token scope before validating arguments. Missing posts and hidden views share one not-found page, and the assets view counts referencing posts. Layout, control, font and accessibility fixes from the screen gallery review.

# 0.1.0 (never published)

First candidate with team SSR, identity, writing, REST/MCP and notifications. Migration 0006 adds opt-in guest access to individually approved revisions.

License original package code under MIT and include third-party notices.
