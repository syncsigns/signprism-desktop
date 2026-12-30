import { brand } from "../brand";

/**
 * Every word the UI shows lives here, so the guard test covers it.
 * A value is a string, or a function returning one (for filling in a name or a number).
 */
export const strings = {
  app: {
    name: brand.name,
  },
  menu: {
    /** Opens the camera panel, as the sign key does. */
    sign: "Sign",
    quit: "Quit",
    /** The desktop app's Edit menu (on a Mac, where copy and paste in the check panel's field come from). */
    edit: "Edit",
    /** The tray menu's way to the note's two buttons, for whoever uses the keyboard or a screen reader. */
    undoLast: "Undo the last one",
    checkLast: "Check the last one",
    /** The sign key's item, with the key that does the same. */
    signWith: (key: string) => `Sign (${key})`,
    settings: "Settings…",
    /** The line for the invitation: the last known time left, or which way the app translates. */
    left: (time: string) => `${time} left on your invitation`,
    invitationInUse: "Using your invitation",
    ownKeys: "Using your own keys",
    noInvitation: "No invitation yet",
    ended: "Your invitation has ended",
    spent: "No time left on your invitation",
  },
  /** The styles' names, as settings and the note after typing show them. */
  styles: {
    message: "Message",
    email: "Email",
    prompt: "Prompt",
    exact: "Exact",
  },
  /** The small note after a take is typed. It never takes the keyboard; the tray menu has its two buttons too. */
  note: {
    typedInto: (app: string) => `Typed into ${app}`,
    /** When the app's name is not known. */
    typed: "Typed",
    unsure: (parts: number) => (parts === 1 ? "1 part unsure" : `${parts} parts unsure`),
    mayBeWrong: "Some parts may be wrong",
    /** "Message." or "Message. 1 part unsure." */
    detail: (style: string, unsure: string | null) => (unsure ? `${style}. ${unsure}.` : `${style}.`),
    /** In another language: "Message, in Spanish." or "Message, in Spanish. 1 part unsure." `language`: its English name. */
    detailIn: (style: string, language: string, unsure: string | null) => (unsure ? `${style}, in ${language}. ${unsure}.` : `${style}, in ${language}.`),
    undo: "Undo",
    check: "Check",
    undone: "Undone",
    /** The Undo sent nothing: the app typed into is not answering (Windows), so a key would not be handled. */
    notUndone: "Not undone",
    notAnswering: (app: string | null) => `${app ?? "The app"} is not responding, so nothing was changed.`,
    /** A video message's link, typed at the cursor (the desktop app). */
    linkTypedInto: (app: string) => `Link typed into ${app}`,
    linkTyped: "Link typed",
    /** The line under it, in place of the style: what the link is. */
    linkDetail: "Link to your message.",
    /** My signs: a word typed as it came that may be one of the person's own signs. The button takes it. */
    offerLabel: (was: string, meaning: string) => `Change “${was}” to ${meaning}`,
    /** The offer changed nothing: what was typed is as it was. */
    notChanged: "Not changed",
    notChangedDetail: (was: string) => `“${was}” is as it was typed.`,
    /** The offer's Undo took the text out and the change could not be pasted: it is on the clipboard (done.firstRemoved). */
    notTypedAgain: "Not typed again",
    /** The same, when the clipboard could not be written either: the note must not say the English is on it. */
    removedNotKept: "The first English was removed. The new English was not typed, and it could not be put on your clipboard.",
    /**
     * No Undo: the app could not see every key since the paste (it was not seeing keys at the paste, it gave nothing
     * since, it was restarted since, or it did not report the click that asked for the Undo), so an Undo might take out
     * what the person typed. Two lines, true in each of those: why, then what to do. `key`: the undo shortcut of the app
     * typed into, in words (keyLabel: "Command+Z", "Control+Z").
     */
    keysUnseen: {
      why: `Undo is off this time. ${brand.name} could not tell if you typed after it.`,
      how: (key: string) => `To remove the English, press ${key}.`,
    },
  },
  /**
   * The sign key cannot be seen right now: the app's way of seeing a key tapped in any app is not working. The tray
   * menu and settings say so, with what to do, until it works again; then this goes by itself. It is never named: the
   * words say what the person sees.
   */
  seeing: {
    title: `${brand.name} cannot see your sign key right now`,
    /** The icon's tooltip meanwhile. */
    tooltip: `${brand.name} cannot see your sign key right now`,
    /** A Mac without the Accessibility permission. */
    macPermission: `Turn on ${brand.name} in System Settings, in Privacy & Security, then Accessibility.`,
    /**
     * A Mac whose permission was taken while its key listener ran: the app never stops a running listener there (a stop
     * can hang it), so once the permission is back only a new run gives a new one.
     */
    macQuitAfter: `After that, quit ${brand.name} and open it again.`,
    /** Windows, and a Mac whose listener did not start: the app tries again every few seconds. */
    keepsTrying: `${brand.name} keeps trying by itself.`,
    /**
     * Only a new run helps: the listener refused to stop (either system), or on a Mac it runs and gives nothing (the app
     * never stops it there).
     */
    stuck: `Quit ${brand.name} and open it again.`,
    /** In the tray menu, above Sign. `standIn`: the fallback key, when it works. */
    menuUntil: (standIn: string | null) => (standIn ? `Until then, use ${standIn} or Sign below.` : "Until then, use Sign below."),
    /** In settings. `where`: menuBar on a Mac, taskbar on Windows. */
    settingsUntil: (standIn: string | null, where: "menuBar" | "taskbar") => {
      const menu = `Sign in the menu of the ${brand.name} icon in the ${where === "menuBar" ? "menu bar" : "taskbar"}`;
      return standIn ? `Until then, use ${standIn}, or ${menu}.` : `Until then, use ${menu}.`;
    },
    /** Opens System Settings at Accessibility (a Mac): the tray's item and the button in settings. */
    openAccessibility: "Open Accessibility settings…",
  },
  /** The desktop app's first run. On a Mac it walks the person to the one permission typing needs. */
  firstRun: {
    title: `Welcome to ${brand.name}`,
    intro: `${brand.name} types your English where your cursor is.`,
    permission: {
      heading: "Allow typing on this Mac",
      why: `To type for you, ${brand.name} needs the Accessibility permission. It lets the app paste your English and notice its own key. Nothing you type is kept.`,
      step1: "Choose Open Accessibility settings below.",
      step2: `Turn on ${brand.name} in the list. Your Mac may ask for your password.`,
      step3: "Come back here. This window sees the change by itself.",
      open: "Open Accessibility settings",
      waiting: "Waiting for the permission.",
      granted: "Allowed. You are ready to sign.",
    },
    how: {
      heading: "How to sign",
      step1: "Click where your English should go.",
      step2: (key: string) => `Tap ${key}, then sign.`,
      step3: (key: string) => `Tap ${key} again when you are done. Your English is typed there.`,
      /** Many keyboards, a Mac's among them, have no Right Control. */
      noKey: (key: string) => `No ${key} on your keyboard?`,
      chooseKey: "Choose another key",
    },
    /**
     * The last question: what happens after signing across all app groups. Its choices are
     * named as settings names them (settings.contexts.afterChoices); each has a line, and its own short signed clip.
     */
    after: {
      heading: "After you sign, what should happen?",
      note: "Your choice applies to all apps. You can change it for each group in settings.",
      type: "When you finish signing, your English is typed at once. You do not check it first.",
      checkWhenUnsure: "Most of the time, your English is typed at once. If the app is not sure about part of it, it shows you first.",
      check: "The app shows you your English every time. Nothing is typed until you approve it.",
      /** The answer could not be kept: the choice on screen is put back to what is kept. */
      notSaved: "That choice could not be kept. It is back to what it was.",
    },
    done: "Done",
    later: "Later",
    next: "Next",
    back: "Back",
    /** Said with the step's heading, so the person knows where they are: "Step 1 of 2". */
    stepOf: (n: number, of: number) => `Step ${n} of ${of}`,
  },
  /**
   * A short signed clip beside fixed text (the notice, the first run's steps and choices). The words beside it say the
   * same, so the clip is an addition and never the only way to read it. Each clip has its own name.
   */
  clip: {
    /** The button's name (it shows only an icon), with what the clip is: "Play the signed clip: Step 1". */
    playLabel: (what: string) => `Play the signed clip: ${what}`,
    pauseLabel: (what: string) => `Pause the signed clip: ${what}`,
    replayLabel: (what: string) => `Play the signed clip again: ${what}`,
    what: {
      notice: "Before you sign",
      "how-1": "Step 1",
      "how-2": "Step 2",
      "how-3": "Step 3",
      "after-type": "Type right away",
      "after-unsure": "Check when unsure",
      "after-check": "Always check",
    },
  },
  /** Key names, as the first run and settings show them. */
  keys: {
    RightOption: "Right Option",
    RightControl: "Right Control",
    RightCommand: "Right Command",
    RightShift: "Right Shift",
    /** Alt on Windows is Option on a Mac. */
    macAlt: "Option",
    /** The same keys by Windows' names. */
    winRightAlt: "Right Alt",
    winRightWindows: "Right Windows key",
    winSuper: "Win",
  },
  permissions: {
    /** Shown by the system when the camera is first asked for (macOS NSCameraUsageDescription). */
    camera: "To see your signing.",
  },
  /** The names of the shipped contexts, and of the one that holds every app no context lists. */
  contexts: {
    ai: "AI tools",
    chat: "Chat",
    email: "Email",
    fallback: "General",
  },
  /** Shown once, before the first recording. The one place Sign-Speak is named in the panels. */
  notice: {
    title: "Before you sign",
    body: `Your video is sent to Sign-Speak, the company whose AI translates ASL into English. Sign-Speak's terms let it keep video it receives and use it to improve its AI. ${brand.name} keeps your video only when you make a video message, or when you add a sign by signing it.`,
    accept: "I understand",
  },
  /** Words on more than one panel. */
  panel: {
    cameraOn: "Camera on",
    cameraOff: "Camera off",
    esc: "Esc",
    enter: "Enter",
    cancel: "Cancel",
    close: "Close",
    sign: "Sign",
    /** "0:07 / 0:30", read aloud. */
    timeUsed: (used: number, max: number) => `${used} of ${max} seconds used`,
    timeSoFar: (seconds: number) => `${seconds} seconds so far`,
    /** Where Sign, Sign again and Sign more were, when too little time is left for a take. */
    noTimeLeft: "No signing time left.",
  },
  /** Where the English goes. `short` is the camera panel's small row. */
  destinations: {
    label: "Where it goes",
    type: { short: "Type", full: "Type it" },
    copy: { short: "Copy", full: "Copy" },
    email: { short: "Email", full: "Email draft" },
    post: { short: "Post", full: "Post" },
    /** On a phone, in place of Email draft and Post: the phone's own share sheet, with the English as text. */
    share: { short: "Share", full: "Share" },
    /** A message link (Message mix): any mix of video, text and a spoken version, chosen with its switches. */
    video: { short: "Link", full: "Message link" },
  },
  /**
   * What a message link carries (Message mix): the check panel's switches under Message link, and the lists' line for
   * each link. A message is a video message only when it has the video.
   */
  mix: {
    heading: "In the message link",
    /** Under the link's choices, which open when Message link is pressed: it makes the link as chosen. */
    make: "Make the link",
    video: "Video",
    videoLine: "Your signing, with your English as captions.",
    text: "Text",
    textLine: "Your English, written out on the link page.",
    /** Both Video and Spoken version are off: Message link waits. Text alone is sent with Copy, Email draft or Post. */
    waiting: "Turn on Video or Spoken version to make a link.",
    /** Video off, and the English longer than a spoken version may be (the server's setting): Message link waits. */
    tooLong: (most: number) => `A spoken version can be at most ${most.toLocaleString("en-US")} characters, and this message is longer. Turn on Video to make a link.`,
    /** A row of the lists: what its link has, in order. */
    names: { video: "video", text: "text", spoken: "a spoken version" },
    /** "" for none: the row then shows no parts line (a link whose spoken version was never asked for). */
    parts: (names: readonly string[]) => (names.length === 0 ? "" : `In this link: ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}.`),
    /** The spoken version's file, once made: on the done panel and on each row that has one. */
    save: "Save audio file",
    /** The system's share menu with the file, on a Mac. */
    share: "Share audio file",
    saved: "Audio file saved.",
    notSaved: "The audio file could not be saved. Try again.",
    notShared: "The audio file could not be shared. Try again.",
    /** The file's name, saved or shared: the same for every message, with nothing of its English or of who made it. */
    audioFile: "spoken-version.mp3",
    /** The save dialog's kind of file. */
    audioFilter: "Audio file",
  },
  /** Another language in place of English: the picker, in settings, on the camera panel and on the browser page. */
  languages: {
    label: "Language",
    /** The button that opens the picker; `name` is the language's English name. */
    choose: (name: string) => `Language: ${name}. Change`,
    /** The browser page's button, where no heading says what it is. */
    current: (name: string) => `Language: ${name}`,
    search: "Find a language",
    searchHint: "Type its name in English or in the language itself.",
    lately: "Used lately",
    all: "All languages",
    none: "No language has that name.",
    close: "Close",
  },
  camera: {
    /** The language this video clip goes out in, when it is not English. A change here is for this clip only. */
    language: (name: string) => `In ${name}`,
    languageLabel: (name: string) => `This video clip is translated into ${name}. Change the language for this video clip only`,
    /** With Message link chosen before signing, in place of the language: a message link is always in English. */
    videoEnglish: "Message links stay in English",
    ready: "Ready",
    readyLine: "Sign when you are ready, then tap again.",
    /** After 5 seconds with no hands seen by a working tracker. */
    noHands: "No hands seen yet. Try more light, and keep your hands in the picture.",
    signing: "Signing",
    tapWhenDone: "Tap again when done.",
    finishing: "Finishing",
    done: "Done",
    /** What happens after the tap. */
    then: {
      type: { message: "Then it is typed as a message.", email: "Then it is typed as an email.", prompt: "Then it is typed as a prompt.", exact: "Then it is typed as translated." },
      checkWhenUnsure: "Then it is typed, or shown to check if unsure.",
      check: "Then it is shown to check.",
      /** When the app cannot yet say which (our server's practice not yet known): true either way. */
      either: "Then it is typed, or shown to check.",
    },
    /** The place for English that forms while you sign. */
    forming: "Still forming",
    formingLabel: "English so far",
    /** In that place before any English has come. */
    liveHint: "Your English will appear here as you sign.",
    /** In that place when English stopped forming during the take: it comes from the recording instead. */
    liveOff: "Your English will show once you are done.",
    /** After Done, while the English that formed is finished. */
    finishingLine: "Your English is almost ready.",
  },
  /** The take ended with no hands seen: nothing was sent. */
  noHands: {
    title: "No hands seen",
    body: "Your hands were not seen, so nothing was sent.",
    help: "Try more light, and keep your hands in the picture.",
    sendAnyway: "Send it anyway",
  },
  translating: {
    title: "Translating",
    line: "This takes about half a minute.",
    /** When English usually forms while signing, and this take goes the long way. */
    oneLine: "This one will take about half a minute.",
  },
  /** Why a take ended before the tap. It is still sent. */
  cutShort: {
    cameraLost: "The camera stopped, so your video clip ended before you tapped.",
    cameraMuted: "Another app took the camera, so your video clip ended before you tapped.",
    hidden: "The window was hidden, so your video clip ended before you tapped.",
    failed: "Recording stopped early, so your video clip ended before you tapped.",
  },
  /**
   * Adding a sign by signing it (My signs, the desktop app): the panel before the first video clip, the words to choose
   * after each one, and the end. It states only what the app does: never that the sign will now come out right.
   */
  addSign: {
    title: (meaning: string) => `Your sign for ${meaning}`,
    steps: "Sign 3 short sentences, each with your sign in it. After each video clip, choose the words that came back for your sign.",
    /** Before the first video clip: each goes to be translated as any other does, and is also kept on this computer. */
    kept: `Each video clip is sent to be translated, as any other is. ${brand.name} also keeps your 3 video clips on this computer until you remove this sign, and never sends them anywhere again. They are stored encrypted.`,
    start: "Start",
    /** The camera panel's line after its first words. */
    then: "Then you choose the words that came back for your sign.",
    clipOf: (n: number, of: number) => `Video clip ${n} of ${of}`,
    choose: "Choose the words that came back for your sign",
    /** The group of word buttons, for a screen reader. */
    words: "What came back",
    guessed: "The words the app guessed are chosen already. Press a word to choose it or not.",
    noGuess: "Press each word that came back for your sign.",
    nothing: "No English came back for this video clip.",
    refused: "These words cannot be kept for a sign. Choose at most 6 words, with no number, date, name on your list, or word like “not”, “maybe” or “must”.",
    missing: "It is missing",
    missingChosen: "Nothing is learned from this video clip.",
    next: "Next video clip",
    finish: "Done",
    /** Our server in practice answered with its saved sample, not the person's signing. */
    practice: "This answer is a practice sample, not your signing, so nothing can be learned from it.",
    learnedTitle: (meaning: string) => `${meaning} is in My signs`,
    learnedLine: (meaning: string) => `When these words come back in a message, ${brand.name} may change them into ${meaning}, or offer to. Each change is marked, so you can put it back.`,
    cannotTitle: `${brand.name} cannot learn this sign yet`,
    /** The words chosen were the meaning itself: the sign came back right, so there was nothing to learn from that clip. */
    rightTitle: (meaning: string) => `Your sign came back as ${meaning}`,
    rightIn: (n: number, meaning: string) =>
      `In ${n === 1 ? "1 video clip" : `${n} video clips`}, your sign came back as ${meaning}, so nothing needed to be learned from ${n === 1 ? "it" : "them"}.`,
    nameOnly: (meaning: string) => `${meaning} is kept on your list as a name.`,
    stoppedTitle: "No signing time left",
    soFar: "What was learned before is kept.",
  },
  check: {
    title: "Check your English",
    shaping: "Still shaping",
    doubtNote: "The marked part may be wrong. Play your video clip to check.",
    /** Read out after a marked part, so it is never shown by color alone. */
    doubtLabel: "not sure",
    markersLost: "Some parts may be wrong. Play your video clip to check.",
    /** The two notes above, for English that has no clip to play (its recording failed). */
    doubtNoteNoClip: "Not sure about the marked part.",
    markersLostNoClip: "Some parts may be wrong.",
    keptAsTranslated: "Kept as translated.",
    /** A person's own key with no clean-up: no model key and no invitation. */
    untidied: "As translated. Nothing tidies the English without a model key or an invitation.",
    clip: "Your video clip",
    play: "Play",
    pause: "Pause",
    whatChanged: "What changed",
    hideChanged: "Hide what changed",
    asTranslated: "As translated:",
    signAgain: "Sign again",
    signMore: "Sign more",
    edit: "Edit",
    editLabel: "Your English",
    editDone: "Done",
    showInAsl: "Show in ASL",
    chip: (name: string) => `Context: ${name}. Change`,
    contexts: "Choose a context",
    keep: (app: string, context: string) => `Keep ${app} in ${context}?`,
    keepYes: "Keep it",
    kept: (app: string, context: string) => `${app} is now in ${context}.`,
    /** After a context with another style is chosen on the chip: that style for the app from now on. */
    always: (style: string, app: string) => `Always use ${style} in ${app}?`,
    alwaysYes: "Always",
    alwaysDone: (style: string, app: string) => `${app} now uses ${style}.`,
    /** After an edit, for each name the signer typed in. */
    remember: (word: string) => `Remember ${word}?`,
    rememberYes: "Remember",
    remembered: (word: string) => `${word} is on your names list.`,
    rememberFailed: (word: string) => `${word} could not be added to your names list. Settings has the list.`,
    /** My signs: words the app changed to one of the person's own signs, and the way to undo it. */
    swapped: (was: string, meaning: string) => `Changed “${was}” to ${meaning}.`,
    putBack: "Put it back",
    /** One word that may be one of the person's own signs: the change is only offered. */
    offer: (was: string, meaning: string) => `Change “${was}” to ${meaning}?`,
    offerYes: "Change it",
    /** My signs: words learned, unasked, for a name already on the list, and the way to forget them. */
    learned: (reading: string, meaning: string) => `Next time, “${reading}” may be changed to ${meaning}.`,
    /** The same for one word (with an article or not), which is only ever offered, never changed by itself. */
    learnedOffer: (reading: string, meaning: string) => `Next time, the app may ask to change “${reading}” to ${meaning}.`,
    forget: "Forget it",
    forgetLabel: (reading: string, meaning: string) => `Forget “${reading}” for ${meaning}`,
    /** The gear: the settings window, with the check kept as it is. */
    settings: "Settings",
    /** One question before an email, a post or a video message goes out, about a part that is unclear. */
    question: {
      /** Over the question: the part of the message it is about. */
      about: (part: string) => `About “${part}”`,
      /**
       * The question over the choices when the part is one the recognition may have misread: the app's own words, never the
       * model's. The doubt is the recognition's, so the words ask nothing about the signing or the signer's English.
       */
      which: "Which one is right?",
      /** Starts a new video clip whose English takes the place of that part. */
      signPart: "Sign that part again",
      fine: "It is fine as it is",
      /** Where Cancel is while the question is open: it puts the question away, and the message and its destinations stay. */
      back: "Back",
      /** Under the answers: what happens once the question is settled, for where the message goes. */
      then: { email: "Then the email draft opens.", post: "Then the new post opens.", video: "Then your message link is made." },
      /** Read out after the part of the English that the question is about, so it is never shown by color alone. */
      partLabel: "the question is about this part",
    },
    /** Another language: the English stays at the top; what goes out, and a translation back, below it. */
    other: {
      /** Over the separate translation of the result back into English. */
      back: "Back into English",
      backLine: "Made from the translation alone, so you can see what the reader gets.",
      making: (name: string) => `Translating into ${name}`,
      backMaking: "Translating it back into English",
      backFailed: "The translation back into English did not work, so it cannot be shown.",
      failed: (name: string) => `Translating into ${name} did not work, so nothing was sent.`,
      tryAgain: "Try again",
      useEnglish: "Use the English",
      /** Over the English, when it goes out in another language. */
      yourEnglish: "Your English",
      /** Over the result: what goes out. */
      message: (name: string) => `Your message in ${name}`,
      /** The English is past the length this can take; only the English can go. */
      tooLong: (name: string) => `This message is too long to translate into ${name} here. You can send the English instead.`,
      /** Numbers, links or names from the English that the check did not find in the result. */
      missing: (name: string, items: string) => `Not found in the ${name}: ${items}. Check it before it goes.`,
    },
  },
  /**
   * The desktop app with neither an invitation nor its own keys yet: the box for an invitation's code, on the panel and
   * in the first run, and the question a link to an invitation asks first.
   */
  invitation: {
    title: "Invitation needed",
    body: `${brand.name} translates with an invitation. Open your invitation link in a browser, choose “Use the desktop app”, and type the code you get. A code works once, for 15 minutes.`,
    label: "Invitation code",
    example: "ABCD-EFGH",
    use: "Use this code",
    checking: "Checking the code",
    added: "Your invitation is ready.",
    addedLine: "Sign whenever you are ready.",
    sign: "Sign now",
    close: "Close",
    refused: {
      format: "A code has 8 letters and numbers, like ABCD-EFGH.",
      wrong: "That code is not right. Check it and try again.",
      used: "That code was used already, has run out, or its invitation has ended. To get a new code, open your invitation link and choose “Use the desktop app”.",
      too_many_tries: "Too many tries. Wait an hour, then try again.",
      network: "No connection. Check your connection, then try again.",
      upstream: "Something went wrong on our side. Try again in a minute.",
      storage: "This computer could not keep the invitation safely, so it was not added.",
      inUse: "Another invitation is in use here.",
    },
    /** The invitation in use can no longer translate: the same box takes a new code, which replaces it. */
    ended: {
      title: "This invitation has ended",
      body: "It can no longer translate. Have a new code? Type it here.",
    },
    spent: {
      title: "Your time is used up",
      body: "This invitation has no translation time left. Have a new code? Type it here.",
    },
    link: {
      title: "Use this invitation?",
      body: "A link asks to add the invitation with this code:",
      replaces: "It replaces the invitation in use now.",
      replacesKeys: "Your own keys stay in use. The invitation adds video messages, and tidies the English when you have no model key.",
      yes: "Use it",
      replace: "Replace it",
      no: "Not now",
    },
    firstRun: {
      heading: "Your invitation",
      body: "Have an invitation? Type its code here. You can also do it when you first sign.",
    },
    /** Our server is in practice: every take gets the same saved English. */
    practice: "Practice: sample English, not your signing.",
    /** A tap on an invitation known to have ended: shown at once while our server is asked again. */
    checkingTitle: "One moment",
    checkingLine: "Checking your invitation.",
  },
  /**
   * The desktop app's settings window. Solid navy. Sign-Speak and the model provider are named only under ownKeys,
   * below; the notice's words are shown again under Privacy.
   */
  settings: {
    build: {
      version: (version: string) => `${brand.name} ${version}`,
      made: (commit: string | undefined, when: string) => commit ? `Build ${commit} · ${when}` : `Built ${when}`,
    },
    windowTitle: `${brand.name} settings`,
    sectionsLabel: "Settings sections",
    sections: { general: "General", contexts: "Contexts", names: "Names", invitation: "Invitation", ownKeys: "Your own keys", privacy: "Privacy" },
    saveFailed: "That change could not be kept, so it was put back.",
    inUse: "In use now",
    general: {
      intro: "The key that starts and ends each video clip.",
      signKey: "Sign key",
      signKeyLine: "Tap it to open the camera, then tap it again when you are done.",
      change: "Change",
      changeLabel: "Change the sign key",
      waiting: "Press the new key now",
      waitingLine: "A right-hand modifier key, a key from F13 to F19, or a combination with Control, Option or Command.",
      waitingLineWindows: "A right-hand modifier key, a key from F13 to F19, or a combination with Control or Alt.",
      cancel: "Cancel",
      got: (key: string) => `${key} is your sign key now.`,
      refused: {
        taken: "That key is taken by another app.",
        same: `That key is kept for another of ${brand.name}'s keys.`,
        notOffered: "That key types letters, so it cannot be the sign key. Try a right-hand modifier key or a combination.",
        invalid: "That key cannot be the sign key. Try a right-hand modifier key or a combination.",
        storage: "The new key could not be saved on this computer, so your sign key has not changed.",
      },
      /** The new key could not be saved, and the old one could not be taken back either: nothing starts a take. */
      storageLost: (key: string) =>
        `The new key could not be saved on this computer. ${key} is now used by another app, so no key opens the camera. Choose another key.`,
      allowed: "Allowed. Your key works now.",
    },
    contexts: {
      intro: "Each group of apps has its own style and its own way of finishing, so there is nothing to pick after you sign.",
      apps: (list: string, more: number) => (more > 0 ? `${list} and ${more} more` : list),
      noApps: "No apps yet",
      fallbackApps: "Any app not listed above",
      edit: (name: string) => `Change ${name}`,
      close: "Done",
      add: "Add a context",
      newName: "New context",
      name: "Name",
      style: "Style",
      after: "After signing",
      afterChoices: { type: "Type right away", checkWhenUnsure: "Check when unsure", check: "Always check" },
      appsHeading: "Apps",
      addApp: "Add an app",
      addAppLabel: "App name",
      addAppHint: "Type its name as it shows in the menu bar or taskbar, or pick one seen lately.",
      addAppButton: "Add",
      seen: "Seen lately",
      moveTo: (app: string) => `Move ${app} to`,
      removeApp: (app: string) => `Remove ${app}`,
      remove: "Remove this context",
      removedLine: "Its apps go to General.",
      fallbackLine: "General holds every app that no context lists. It cannot be removed.",
      language: "Language",
      /** Beside After signing, when a language other than English was chosen and After signing is Always check. */
      languageCheck:
        "After signing is now Always check, so you can see your message translated back into English before it is typed. You can change this.",
      full: "There is no room for more.",
    },
    /** My signs: the names section, with what each name's sign has come back as. */
    signs: {
      title: "My signs and names",
      intro: `When you change words into one of these names on the check panel, ${brand.name} keeps the words your sign came back as, and uses them to fix your next messages. Changes it makes are marked, so you can put them back.`,
      readings: "Came back as",
      removeReading: (reading: string, meaning: string) => `Remove “${reading}” from ${meaning}`,
      /** Add a sign by signing it: what it means first, then the panel. */
      addHeading: "Add a sign by signing it",
      addLabel: "What does your sign mean?",
      addLine: "Type the name or word. Then sign it in 3 short sentences on the panel, and choose the words that came back for it.",
      addStart: "Sign it",
      addBusy: "The panel is in use. Close it, then try again.",
      addNoWay: "To add a sign, you need an invitation or your own keys.",
      addOpened: "The panel is open. Sign there.",
      /** Under the list: what a name's remove button takes with it. */
      removeLine: "Removing a name also removes, at once, the words its sign came back as and any video clips of it.",
      /** Shown when clips of a removed sign could not be deleted (a file in use): tried again at each start and change. */
      clipsLeft: `Some video clips of a sign you removed could not be deleted from this computer yet. ${brand.name} tries again each time it starts and each time you change this list.`,
    },
    names: {
      intro: "Names and unusual words you sign. They are sent with each video clip, to help spell them right.",
      label: "Name or word",
      add: "Add",
      remove: (name: string) => `Remove ${name}`,
      empty: "No names yet. Add one here, or when you correct one on the check panel.",
      already: "That one is on the list already.",
      full: "The list is full.",
      tooLong: "That is too long for a name.",
    },
    invitation: {
      intro: "An invitation lets you translate through our server, with a set amount of time.",
      pays: "The invitation pays for translating. You pay nothing.",
      left: (time: string) => `${time} left`,
      leftUnknown: "The time left shows after the next answer from our server.",
      none: "There is no invitation on this computer yet.",
      code: "Have a code?",
      replaces: "A new code takes the place of the invitation on this computer.",
      use: "Use the invitation",
      /** The invitation's video messages, made on this computer or anywhere else, each with Delete this link. */
      videosLine: "Links made with this invitation. You can delete any of them, even after the invitation has ended.",
      videosNone: "No message links yet.",
      videosLoading: "Getting your message links.",
      videosNotLoaded: "Your message links could not be shown. Check your connection, then try again.",
    },
    privacy: {
      intro: "What leaves this computer, and what stays on it.",
      /**
       * What the app does with keys and clicks, exactly as the code does (keyListener.ts, taps.ts, ownKeys.ts,
       * afterTyping.ts, listenerKeeper.ts): each key and button going down or up reaches it, reduced to the sign keys'
       * names, "a modifier", "another key" or "a click"; it is held in memory for the tap (seconds), the app's own
       * keystrokes (60 s at most) and the count of keys since a paste (the Undo minute); nothing is written or sent.
       */
      keysHeading: "Keys and clicks",
      keysLine: `${brand.name} notices when you press or let go of a key (except Caps Lock) or a mouse button, unless your computer keeps it from apps, as a Mac does while you type a password. It uses this only to find your sign key, to wait until you let go of keys before it types, to tell its own typing from yours, to turn Undo off once you type or click somewhere else, and to check that it still notices your keys and clicks. It does not save which keys you press, and it sends nothing about your keys or clicks.`,
      videoHeading: "Your video",
      history: "Keep a history on this computer",
      historyLine: "The last 50 results, as text only, encrypted on this computer. Never video.",
      historyEmpty: "Nothing kept yet.",
      historyLabel: "History",
      copy: "Copy",
      copied: "Copied.",
      delete: "Delete",
      deleteAll: "Delete all",
      deleteAllQuestion: "Delete everything in the history?",
      keepThem: "Keep them",
      turnOffQuestion: "Turn off the history and delete what is kept?",
      turnOff: "Turn off and delete",
      keepOn: "Keep it on",
      corrections: "Send my corrections to improve translation",
      correctionsLine:
        "When you edit the English of a video clip that came back as one phrase, your corrected English is sent to the company whose AI translates your signing. It is sent on your own key, with a note of which translation it fixes. Other edits are not sent. No video is sent.",
      /** What happened to an entry's English, and when. */
      entryIn: (app: string, when: string) => `Typed into ${app}, ${when}`,
      entryTyped: (when: string) => `Typed, ${when}`,
      entryClipboard: (when: string) => `Left on the clipboard, ${when}`,
      entryEmail: (when: string) => `Opened as an email draft, ${when}`,
      entryPost: (when: string) => `Opened as a post, ${when}`,
      /** Each entry's buttons by the start of its English, so each has its own name. */
      copyEntry: (start: string) => `Copy “${start}”`,
      deleteEntry: (start: string) => `Delete “${start}”`,
      deleteFailed: "That entry could not be deleted. Try again.",
      clearFailed: "The old history could not be deleted from this computer.",
      clearFailedOn: "The history you deleted could not be deleted from this computer, so its entries are still in the list.",
      tryAgain: "Try again",
      /** Deleting all of this app's data from this computer: the one way on a Mac, where the app is dragged to the Trash. */
      forgetHeading: "Delete my data from this computer",
      forgetLine: `Deletes your invitation, your own keys, the history, your contexts and names, and your settings from this computer. Then ${brand.name} starts again as it did the first time.`,
      /** Under forgetLine: the video clips kept when a sign is added by signing it (My signs) go too. */
      forgetMySigns: "It also deletes the video clips of the signs you added by signing them.",
      forgetInvitation: "This does not end your invitation. To use it here again, open your invitation link and choose “Use the desktop app” to get a new code.",
      forget: "Delete my data",
      forgetQuestion: "Delete your invitation, your own keys, the history, your contexts and names, your settings, and the video clips of your signs from this computer?",
      forgetKeep: "Keep my data",
      forgetWorking: "Deleting…",
      /** What could not be deleted (the parts below, joined with commas), and what to do. Nothing more is saved until the app starts again. */
      forgetFailed: (left: string) => `Not everything could be deleted. Still on this computer: ${left}. Try again, or quit ${brand.name} and open it again first.`,
      forgetParts: {
        secrets: "your invitation and own keys",
        history: "the history",
        settings: "your contexts, names and settings",
        mySigns: "the video clips of your signs",
        browser: "the app's other saved files",
      },
    },
  },
  /**
   * The Windows uninstaller's question, put into the installer when it is built (build/installer-script.ts): the
   * running app cannot show it. The app's name is the brand's, given when the installer is built.
   */
  uninstall: {
    question: "Delete your invitation, your own keys, the history, your contexts and names, your settings, and the video clips of your signs too?",
    keep: (name: string) => `If you keep them, they will be here when you install ${name} again.`,
    notDeleted: (folder: string) => `Some of your data could not be deleted. It is in ${folder}. You can delete that folder yourself.`,
  },
  /**
   * A person's own keys: the desktop app's settings, and the browser version's own-keys box (`browser`). The one place
   * the model provider is named, and one of two that name Sign-Speak. Never as if Sign-Speak would not be needed.
   */
  ownKeys: {
    intro: "Translate on your own accounts. Your keys are kept encrypted on this computer and used only by this app.",
    pays: "Sign-Speak bills you directly for your signing.",
    /** With the model key too. */
    paysBoth: "Sign-Speak and Anthropic bill you directly.",
    signSpeak: "Sign-Speak secret key",
    signSpeakLine: "Translates your signing into English. Use a secret key from your Sign-Speak account.",
    model: "Anthropic key (you can skip this)",
    modelLine: "Tidies the English into the style of each context. Without it, your invitation tidies it, if you have one.",
    /** A take on the person's key whose English as they sign stops part way is sent again as a recording, once. */
    billedTwice: "If the English stops coming as you sign, your video is sent once more, and Sign-Speak may bill you for both.",
    /**
     * The panel's code box, with no Sign-Speak key saved (no invitation yet, or one used up or ended): a key works too,
     * and the button opens Settings at Your own keys. (With a key saved, the key takes over and the box does not show.)
     */
    instead: {
      line: "You can also sign with your own Sign-Speak key.",
      open: "Add my own key",
    },
    /** Who tidies the English now, in the order the app uses: the model key, else the invitation, else no one. */
    tidiedByModel: "Your Anthropic key tidies the English.",
    tidiedByInvitation: "Your invitation tidies the English. Add an Anthropic key to tidy it on your own account.",
    untidied: "Nothing tidies the English: it comes as translated. Add an Anthropic key, or an invitation, to tidy it.",
    local: "Coming soon: tidy the text on this computer, at no cost. Translating your signing will still use Sign-Speak.",
    show: "Show",
    hide: "Hide",
    save: "Save",
    saved: "Saved.",
    savedKey: "Saved key",
    refused: "Not saved. Check the key and paste it again.",
    storage: "This computer could not keep the key safely, so it was not saved.",
    replace: "Replace",
    remove: "Remove",
    removed: "Removed.",
    use: "Use my own keys",
    needSignSpeak: "Save your Sign-Speak key to translate with it.",
    firstUse: "A key that is not right shows the next time you sign.",
    /** What the panel offers on own keys with no invitation: no Video message, which needs our server to keep the video. */
    noVideo: "Message links need an invitation. With your own keys you can type, email and post.",
    /**
     * The browser version's own-keys box, reached from the sign page. Each key is kept in the tab's session storage: a
     * tab duplicated from it has a copy, and closing the tab forgets it.
     */
    browser: {
      title: "Your own keys",
      where: "Your key stays in this browser. We never get it. It is forgotten when you close this tab.",
      /** Shown when the invitation has no signing time left: the box is asked for outright. */
      ask: "This invitation has no signing time left. To sign, add your own Sign-Speak secret key.",
      signSpeak: "Sign-Speak secret key",
      signSpeakLine: "Use a secret key from your Sign-Speak account. Your video goes from this browser straight to Sign-Speak. Sign-Speak bills you for your signing. We are not billed.",
      billedTwice: "If the English stops coming as you sign, your video is sent once more, and Sign-Speak may bill you for both.",
      model: "Anthropic key (you can skip this)",
      modelLine: "Without it, your invitation tidies the English. With it, the English goes from this browser to Anthropic to be tidied.",
      use: "Check and use",
      checking: "Checking the key",
      accepted: "Key checked. It is in use.",
      refusedSignSpeak: "Sign-Speak did not accept this key, so it was not kept. Check that it is a secret key, then paste it again.",
      refusedModel: "Anthropic did not accept this key, so it was not kept. Check it, then paste it again.",
      unreachable: "The key could not be checked, so it was not kept. Check your connection, then try again.",
      notAKey: "That is not a key: a key has no spaces in it. Paste it again.",
      inUse: "Key in use",
      forget: "Forget this key",
      forgotten: "Key forgotten. It is gone from this tab.",
      show: "Show",
      hide: "Hide",
      close: "Close",
    },
  },
  /** Posting opens a network's own compose window. The names are the networks' own. */
  post: {
    networks: { x: "X", bluesky: "Bluesky", threads: "Threads", linkedin: "LinkedIn" },
    /** The desktop app's menu of ways to post: each opens a new post with the English in it, and nothing is posted. */
    on: (network: string) => `Post on ${network}`,
    /** The system's share menu, on a Mac. */
    share: "Share",
  },
  /** After a video message is made: its link, its video on the way, and deleting it. The link page's own words are the server's. */
  video: {
    title: "Your video message",
    /** The list of an invitation's video messages, with a way to delete each, even after the invitation has ended. */
    listTitle: "Your message links",
    /** "Made Dec 17, 3:00 PM": when a message was made, in the reader's own time. */
    made: (when: string) => `Made ${when}`,
    state: {
      waiting: "Getting the video ready.",
      ready: "Ready to play.",
      some_failed: "A video clip could not be prepared. The link shows the English for the whole message.",
      failed: "The video could not be prepared. The link shows the English only.",
    },
    /** The same, for a link whose text the signer left off: there is no English on its page to point to. */
    stateNoText: {
      some_failed: "A video clip could not be prepared, so the link skips it.",
      failed: "The video could not be prepared.",
    },
    link: "Link to your video message",
    /** The same field, on a row whose link has no video (Message mix). */
    linkNoVideo: "Link to your message",
    copy: "Copy link",
    copied: "Link copied.",
    notCopied: "The link could not be copied here. Select it and copy it.",
    open: "Open the link",
    sending: (percent: number) => `Sending your video: ${percent}%`,
    retrying: "The connection was lost. Trying again.",
    failed: "Your video did not finish sending. Until it does, the link shows your English only.",
    failedNoText: "Your video did not finish sending. Until it does, the link cannot show it.",
    sendAgain: "Send the video again",
    sent: "Video sent. The link plays it as soon as it is ready.",
    delete: "Delete this link",
    confirm: "Delete this link? The video is removed, and the link stops working for everyone who has it.",
    /** For a link without video. */
    confirmNoVideo: "Delete this link? Its spoken version is removed, and the link stops working for everyone who has it.",
    confirmYes: "Delete it",
    keep: "Keep it",
    deleting: "Deleting",
    deleted: "Link deleted. The video is removed.",
    deletedPending: "Link deleted, and it no longer works. The video is still being removed. This happens on its own.",
    deletedNoVideo: "Link deleted. Its spoken version is removed.",
    deletedPendingNoVideo: "Link deleted, and it no longer works. Its spoken version is still being removed. This happens on its own.",
    deleteFailed: "The link could not be deleted. Check your connection, then try again.",
    /** A browser shows its own words when the page is left; this is for those that show the page's. */
    leave: "Your video is still sending. If you leave now, it stops.",
    /** The desktop app's question when Quit comes while a video is still sending. */
    quitTitle: "Your video is still sending.",
    quitBody: "If you quit now, it stops, and the link cannot show your video.",
    quitKeep: "Keep sending",
    quitAnyway: "Quit anyway",
    /** The same question, when Delete my data comes while a video is still sending: the app starts again after it. */
    deleteBody: "If you delete your data now, the app starts again, your video stops, and the link cannot show it.",
    deleteAnyway: "Delete anyway",
    /** The tray menu's line while a video is on its way, and when one did not finish. */
    menuSending: (percent: number) => `Sending your video: ${percent}%`,
    menuFailed: "A video did not finish sending",
  },
  /**
   * A spoken version of a video message: the English the signer approved, read aloud by a voice they choose, for the
   * hearing person who opens the link. The only place the word "voice" is used. No sound terms (pitch, accent and the
   * like): a line says who a voice sounds like and how that person comes across, in common words.
   */
  spoken: {
    /** The check panel's switch, one of the message link's three (Message mix). */
    add: "Spoken version",
    addLine: "A hearing person who opens the link can play your English out loud.",
    question: "Which voice is most like you?",
    questionLine: "Choose the one closest to how you see yourself. You can change it any time.",
    groups: { woman: "Woman", man: "Man", either: "Either" },
    /** Woman Voice 5, a woman in her 60s, comes once there is one to offer. */
    voices: {
      "woman-1": { label: "Woman Voice 1", description: "Sounds like a woman in her 20s. Happy and fun." },
      "woman-2": { label: "Woman Voice 2", description: "Sounds like a woman in her 20s. Calm and confident." },
      "woman-3": { label: "Woman Voice 3", description: "Sounds like a woman in her 40s. Happy and kind." },
      "woman-4": { label: "Woman Voice 4", description: "Sounds like a woman in her 40s. Calm and professional." },
      "man-1": { label: "Man Voice 1", description: "Sounds like a man in his 20s. Happy and excited." },
      "man-2": { label: "Man Voice 2", description: "Sounds like a man in his 20s. Relaxed and friendly." },
      "man-3": { label: "Man Voice 3", description: "Sounds like a man in his 40s. Friendly and kind." },
      "man-4": { label: "Man Voice 4", description: "Sounds like a man in his 40s. Calm and serious." },
      "man-5": { label: "Man Voice 5", description: "Sounds like a man in his 60s. Calm and wise." },
      "neutral-1": { label: "Neutral Voice 1", description: "Sounds like someone in their 40s, man or woman. Calm and relaxed." },
    },
    /** Where the English goes to be made into a spoken version: plain dealing, with no name. */
    where: "To make it, your English goes to an outside service.",
    /** The switch is on and no voice is chosen yet: Message link waits for one. */
    chooseForVoicemail: "Choose a voice for your voicemail.",
    change: "Change voice",
    keep: "Use this voice",
    choose: "Choose a voice, or turn off the spoken version.",
    /** On the done panel, after a video message with a spoken version asked for. */
    done: {
      making: "Its spoken version is being made. You can start the next message.",
      added: "It has a spoken version.",
      spent: "A spoken version could not be added: there are none left for now. Your video message is not changed.",
      too_long: "A spoken version could not be added: the message is too long for one. Your video message is not changed.",
      failed: "A spoken version could not be made this time. Your video message is not changed. You can try again from your message links.",
    },
    /** The same, after a message link without video, where there is no video message to be unchanged. */
    doneAlone: {
      making: "Its spoken version is being made. You can start the next message.",
      added: "It has a spoken version.",
      spent: "A spoken version could not be added: there are none left for now.",
      too_long: "A spoken version could not be added: the message is too long for one.",
      failed: "A spoken version could not be made this time. You can try again from your message links.",
    },
    /** A video message's spoken version, on a row of the lists of video messages and on the note after typing a link. */
    state: {
      making: "Spoken version: being made",
      added: "Spoken version: added",
      spent: "Spoken version: none left for now",
      too_long: "Spoken version: too long for one",
      failed: "Spoken version: could not be made",
      /** The row's button, where trying again can work. */
      retry: "Add a spoken version",
    },
  },
  /**
   * Leaving a video message's spoken version as a voicemail: on a row of the video messages that has one. The
   * outside service is never named.
   */
  voicemail: {
    /** The row's button, which opens the card. */
    destination: "Voicemail",
    saved: "Your English goes to an outside service to make the audio. A link to the audio is saved in your messages. Anyone with the link can play it.",
    preparing: "Making your spoken version…",
    readyLater: "The spoken version could not be made. Try again in your saved messages.",
    open: "Leave it as a voicemail",
    title: "Leave it as a voicemail",
    /** What the app does with it, and what for; that it is left in the box is the service's to do, and not stated. */
    intro: "Your spoken version is sent to an outside voicemail service, to be left in their voicemail box.",
    phone: "Their phone number",
    phoneHint: "A US or Canadian number, with the area code.",
    english: "Your English",
    videophone: {
      add: "Add my videophone number",
      addLine: "So they can call you back through an interpreter.",
      field: "Your videophone number",
      /** Above the line the videophone number adds, shown word for word. */
      added: "Added at the end",
      twice: "In the voicemail, your number is given twice, one digit at a time.",
    },
    /**
     * The line added at the end of the voicemail when the signer adds their videophone number. `shown` is on the card;
     * `spoken` is what is read out, the number one digit at a time with pauses, twice. Their words are the same.
     */
    line: {
      shown: (number: string) => `You can call me back at ${number}. That is my videophone number, so an interpreter will be on the call with us.`,
      spoken: (digits: string) => `You can call me back at ${digits}... ${digits}. That is my videophone number, so an interpreter will be on the call with us.`,
    },
    /** The outside service is named in `intro`; this says only that the app cannot take it back. */
    outside: "Once it is sent, you cannot take it back.",
    send: "Send the voicemail",
    sending: "Sending",
    close: "Close",
    /** Why Send cannot be pressed yet. */
    blocked: {
      phone: "Type their whole phone number: 10 digits, with the area code.",
      videophone: "Type your whole videophone number, 10 digits, or turn it off.",
      same: "The two numbers are the same. Type their number, not yours.",
    },
    /** Why the server did not send it. */
    refused: {
      bad_phone: "That phone number cannot be used. Use a US or Canadian number.",
      bad_videophone: "Your videophone number cannot be used. Check it, or turn it off.",
      same_number: "That is the number the voicemail is sent from. Type another number.",
      /** Any earlier try at that number on this message, whatever became of it: so "tried", never "left". */
      already: "This message was already tried at that number, so it is not sent again.",
      spent: "No more voicemails can be sent for now.",
      not_ready: "This message has no spoken version yet.",
      failed: "The voicemail could not be sent this time. Nothing was sent. You can try again.",
      /** The answer did not come back: it may have gone, so it is not sent again. */
      unknown: "It is not known whether it was sent, so it is not sent again.",
    },
    /**
     * How it went, as the card shows it after Send: what the outside service answered, told as its answer, since
     * nothing in the app can see the phone.
     */
    state: {
      sending: "Sent to the voicemail service.",
      delivered: "The voicemail service tells us it was delivered.",
      failed: "The voicemail service tells us it was not delivered.",
    },
    /** The caller the voicemail asks to be shown: what was asked for, not what their phone shows. */
    callerId: {
      videophone: (number: string) => `It asks for your videophone number, ${number}, to be shown as the caller.`,
      account: "It asks for the number of the account the voicemail is sent from to be shown as the caller.",
      /**
       * The first send was refused with an answer that mentioned the caller ID, told here as "the number shown as the
       * caller" (which refusals are about it is the app's guess, so the cause is not stated): it was sent once more,
       * asking for the account's number.
       */
      refused:
        "The voicemail service refused the first try, and its answer mentioned the number shown as the caller, so it was sent again, asking for the number of the account the voicemail is sent from to be shown as the caller. Your number is still in the voicemail.",
    },
    /**
     * Why it was not delivered, for each reason the outside service gives, told as its reason (after `state.failed`);
     * `unknown` for any other.
     */
    reasons: {
      caller_id_blocked: "Its reason: their phone company blocked the number it was sent from.",
      no_voicemail_found: "Its reason: no voicemail box could be found for this number.",
      voicemail_full: "Its reason: their voicemail box may be full, or not set up yet.",
      not_covered: "Its reason: the service cannot reach this number.",
      voicemail_busy: "Its reason: their voicemail box was busy.",
      incompatible: "Its reason: this number's phone company does not take voicemails this way.",
      no_credit: "Its reason: the account the voicemail is sent from has no voicemails left.",
      no_voicemail_service: "Its reason: this number has no voicemail.",
      same_as_caller_id: "Its reason: the number it went to is the same as the number it was sent from.",
      bad_audio: "Its reason: the spoken version could not be used.",
      audio_too_short: "Its reason: the spoken version was too short.",
      do_not_dial: "Its reason: this number is on a do-not-dial list.",
      unknown: "It gave no reason.",
    },
  },
  working: {
    preparing: "Getting it ready",
    type: "Typing",
    copy: "Copying",
    email: "Opening your email",
    post: "Opening a new post",
    /** While the phone's share sheet is open over the page. */
    share: "Sharing",
    video: "Making your message link",
    /** After 10 seconds still sending. What went out may have arrived, so nothing is sent again by itself. */
    slow: "This is taking longer than usual. It may still finish.",
  },
  done: {
    type: "Typed.",
    copy: "Copied.",
    email: "Email draft opened.",
    post: "Ready to post.",
    /** The share sheet passed the English to the app the person chose there. */
    share: "Shared.",
    video: "Video message made.",
    /** A message link without video (Message mix): not a video message. */
    link: "Message link made.",
    /** The English could not be typed: the app in front changed, or typing is not allowed yet. */
    clipboard: "It is on your clipboard. Paste it where you want it.",
    /** A video message's link could not be typed: it is on the clipboard instead. */
    linkClipboard: "The link is on your clipboard. Paste it where you want it.",
    /** Type it after Check, when the first text could no longer be undone: it is left alone, never typed twice. */
    firstKept: "The first English is still where it was typed. The new English is on your clipboard: paste it where you want it.",
    /** Type it after Check removed the first text, then the app in front changed (or the paste failed) before the new one went in. */
    firstRemoved: "The first English was removed. The new English is on your clipboard: paste it where you want it.",
  },
  errors: {
    tryAgain: "Try again",
    /** On an error that the settings window can put right (a key not accepted). */
    openSettings: "Open settings",
    sendAgain: "Send again",
    /** After Sign again or Sign more: back to the English already made. */
    back: "Back to your English",
    /** A take refused as longer than the time left, while some time is still left. */
    overTime: { title: "Longer than your time left", body: "That video clip was longer than the signing time you have left. Sign again, a little shorter." },
    /** Copy was refused: the English shows in a box to copy by hand. */
    copyRefused: { title: "Could not copy", body: "This browser did not allow the copy. Select your English below and copy it, or try again.", label: "Your English, to copy" },
    /**
     * On a phone (ui/phone.tsx), which offers no Email draft or Post: the bodies of these refusals name Copy, which
     * every phone has. Their titles, and a computer's words, are as in codes.
     */
    onPhone: {
      messages_spent: "This invitation has made all the message links it can. Your English is kept: copy it instead.",
      spoken_too_long: "A link without video needs a spoken version, and this message is longer than one can be. Your English is kept: turn on Video, or copy it instead.",
      spoken_spent: "A link without video needs a spoken version, and there are none left for now. Your English is kept: turn on Video, or copy it instead.",
    },
    codes: {
      camera_refused: {
        title: "Camera not allowed",
        body: `${brand.name} needs the camera to see your signing. In a browser, allow it from the camera mark in the address bar. On a Mac, open System Settings, then Privacy & Security, then Camera. On Windows, open Settings, then Privacy & security, then Camera.`,
      },
      camera_missing: { title: "No camera found", body: "Connect a camera, then try again." },
      camera_busy: { title: "Camera in use", body: "Another app is using the camera. Close that app, then try again." },
      camera_lost: { title: "Camera stopped", body: "The camera stopped before you signed. Check that it is connected, then try again." },
      take_stalled: { title: "Recording stopped", body: "The recording stopped by itself, and nothing was saved. Sign again." },
      take_empty: { title: "Nothing recorded", body: "That video clip had nothing in it. Sign again." },
      recorder_failed: { title: "Recording failed", body: "Recording could not start. Sign again." },
      recorder_unsupported: { title: "Recording not possible here", body: "This browser cannot record video for us. Try another browser." },
      take_too_large: { title: "Video clip too large", body: "That video clip is too large to send. Sign again, a little shorter." },
      take_too_long: { title: "Video clip too long", body: "A video clip can be 30 seconds at most. Sign again in shorter parts." },
      unreadable: { title: "Could not translate that video clip", body: "No English came back from that video clip. Sign again." },
      timeout: { title: "No answer in time", body: "The translation took too long. Sign again, or send this video clip again." },
      network: { title: "No connection", body: "Check your connection, then try again." },
      upstream: { title: "Translation is not working", body: "Something went wrong on our side. Try again in a minute." },
      invitation_needed: { title: "Invitation needed", body: `${brand.name} needs an invitation to translate.` },
      browser_closed: { title: "Browser version closed", body: `Signing in the browser is turned off. Use the ${brand.name} desktop app, for Mac and Windows.` },
      invitations_gone: { title: "No invitations left", body: "All invitations are in use for now." },
      allowance_spent: { title: "Your time is used up", body: "Your invitation has no translation time left." },
      account_cap: { title: "Translation is paused", body: `${brand.name} has used all its translation time for now.` },
      avatar_spent: { title: "ASL clips are used up", body: "There is no time left for ASL clips." },
      bad_key: { title: "Key not accepted", body: "Check your key in settings." },
      send_failed: { title: "Could not finish", body: "Your English is kept. Try again." },
      not_translated: { title: "Could not translate", body: "This video clip was not translated. Try again." },
      messages_spent: {
        title: "No message links left",
        body: "This invitation has made all the message links it can. Your English is kept: copy it, email it or post it instead.",
      },
      /** A message link without video, refused because its spoken version could not be made now (Message mix). */
      spoken_too_long: {
        title: "Too long for a spoken version",
        body: "A link without video needs a spoken version, and this message is longer than one can be. Your English is kept: turn on Video, or copy it, email it or post it instead.",
      },
      spoken_spent: {
        title: "No spoken versions left for now",
        body: "A link without video needs a spoken version, and there are none left for now. Your English is kept: turn on Video, or copy it, email it or post it instead.",
      },
    },
  },
} as const;
