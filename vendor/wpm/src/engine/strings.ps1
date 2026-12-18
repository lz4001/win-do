# strings.ps1 -- every human-visible string the HUD draws, in one table per language.
#
# WHY THIS FILE EXISTS. The HUD is the one surface this product shows to a person who is not reading
# code: "an agent is about to use your mouse", "the interrupt key is Ctrl+Alt+X", "returned". Those
# sentences were hardcoded Chinese in hud.ps1, while the repository ships ten languages of README,
# INSTALL and CHANGELOG. A user who reads the English README and then sees a Chinese HUD has been told
# two different things about who this product is for.
#
# WHY A PS1 TABLE AND NOT A JSON FILE. The HUD's window is created inside its own runspace, and a file
# read there is one more thing that can fail on a locked-down machine. This file is dot-sourced by
# hud.ps1 in the SAME session that compiles the window, so the words are in memory before the window
# exists. It is also the shape the rest of this engine already uses (one file, one table, no loader).
#
# THE CONTRACT, which the gate enforces:
#   * every table has EXACTLY the keys in $WpmHudKeys -- no more, no fewer;
#   * no value is empty;
#   * only the zh table contains CJK code points (a half-translated table is how "Translated" becomes a
#     lie: the missing key falls back to the key NAME, which is visible, not silent);
#   * Get-WpmHudWord returns the KEY ITSELF when it has no word, so a missing translation reads as
#     `armingLine` on screen -- obviously wrong, never plausibly wrong.
#
# PLACEHOLDERS are {0}, {1}, ... and are formatted by the caller with -f. They are part of the contract:
# a translation that drops {0} loses the number it was supposed to show, so the gate checks the
# placeholder set of every value against the English one.

$script:WpmHudKeys = @(
  'armingLine',    # {0} = the action being attempted
  'chordCancel',   # the hint next to the keycap while arming
  'chordMissing',  # shown as TEXT when no chord registered
  'activeLine',    # {0} = the action, {1} = elapsed seconds, {2} = limit seconds
  'injected',      # {0} = characters injected so far
  'returned',      # the done line
  'chordActive',   # the hint next to the keycap while active
  'btnCancel',
  'btnStop',
  'btnDone',
  'handoffLine',   # {0} = the action -- the PERSON holds the desktop; the HUD stays up until released
  'chordRelease',  # the hint next to the keycap in the human-control phase
  'btnRelease',
  'settleLine',    # the phase between held and returned: what was held is being released
  'bannerLine',    # {0} = the action, {1} = the state word, {2} = the abort chord
  'bannerLive',    # the live-dot label next to the capsule
  'stateThinking', 'stateActing', 'stateHandoff', 'stateSettle', 'statePreparing', 'statePaused', 'stateFlash',
  'progressTitle',
  'stateRunning',
  'stateReturned',
  'progressBody',
  'progressDoneLine',
  'shapeRead',
  'shapeWrite',
  'shapeTakeover',
  'actionOther'
)

# The ten languages the repository already ships docs in. Keys are the LANGUAGE TAGS, matching the
# primary subtag of a locale: 'zh-CN' resolves to 'zh', 'pt-BR' to 'pt', anything unknown to 'en'.
$script:WpmHudStrings = @{
  en = @{
    armingLine   = 'About to use your mouse/keyboard/focus · {0}'
    chordCancel  = 'to cancel'
    chordMissing = 'No interrupt key available -- use the button'
    activeLine   = 'In use · {0} · {1}s of {2}s'
    injected     = '{0} characters injected'
    returned     = 'Returned: the cursor is back'
    chordActive  = 'to interrupt'
    btnCancel    = 'Cancel'
    btnStop      = 'Stop'
    btnDone      = 'Done'
    handoffLine  = 'You have the desktop -- the agent is waiting · {0}'
    chordRelease = 'to hand back'
    btnRelease   = 'Hand back'
    settleLine   = 'Settling: releasing what was held'
    progressTitle = 'WPM · step {0} · {1}'
    stateRunning  = 'running'
    stateReturned = 'returned'
    progressBody  = '{0} calls · {1}s · {2} chars'
    progressDoneLine = 'Returned · {0}s total'
    shapeRead     = 'reading'
    shapeWrite    = 'acting on a window'
    shapeTakeover = 'real pointer'
    actionOther   = 'an action'
    bannerLine    = 'Takeover · {0} · {1} · {2}'
    bannerLive    = 'live'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'settling'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  zh = @{
    armingLine   = '即将使用你的鼠标/键盘/焦点 · {0}'
    chordCancel  = '可取消'
    chordMissing = '中断键不可用，请点按钮'
    activeLine   = '占用中 · {0} · 已用 {1}s / 上限 {2}s'
    injected     = '已注入 {0} 字'
    returned     = '已归还：光标已复位'
    chordActive  = '可中断'
    btnCancel    = '取消'
    btnStop      = '停止'
    btnDone      = '完成'
    handoffLine  = '你正在操作桌面，agent 在等 · {0}'
    chordRelease = '交回'
    btnRelease   = '交回'
    settleLine   = '正在收尾：释放已占用的焦点'
    progressTitle = 'WPM · 第 {0} 步 · {1}'
    stateRunning  = '进行中'
    stateReturned = '已归还'
    progressBody  = '第 {0} 次调用 · {1}s · 已注入 {2} 字'
    progressDoneLine = '已归还 · 总耗时 {0}s'
    shapeRead     = '读取'
    shapeWrite    = '操作窗口'
    shapeTakeover = '真实光标'
    actionOther   = '某个动作'
    bannerLine    = '接管中 · {0} · {1} · {2}'
    bannerLive    = '在线'
    stateThinking = '思考'
    stateActing   = '操作'
    stateHandoff  = '交接'
    stateSettle   = '收尾'
    statePreparing= '准备'
    statePaused   = '暂停'
    stateFlash    = '闪断'
  }
  ja = @{
    armingLine   = 'マウス/キーボード/フォーカスを使用します · {0}'
    chordCancel  = 'でキャンセル'
    chordMissing = '中断キーがありません -- ボタンを使用してください'
    activeLine   = '使用中 · {0} · {1}秒 / 上限 {2}秒'
    injected     = '{0} 文字を入力しました'
    returned     = '返却済み: カーソルを戻しました'
    chordActive  = 'で中断'
    btnCancel    = 'キャンセル'
    btnStop      = '停止'
    btnDone      = '完了'
    handoffLine  = 'あなたが操作中です（エージェントは待機） · {0}'
    chordRelease = '返す'
    btnRelease   = '返す'
    settleLine   = '収束中: 占有していたものを解放しています'
    progressTitle = 'WPM · ステップ {0} · {1}'
    stateRunning  = '実行中'
    stateReturned = '返却済み'
    progressBody  = '{0} 回目の呼び出し · {1}秒 · {2} 文字'
    progressDoneLine = '返却済み · 合計 {0}秒'
    shapeRead     = '読み取り'
    shapeWrite    = 'ウィンドウ操作'
    shapeTakeover = '実際のカーソル'
    actionOther   = 'ある操作'
    bannerLine    = '引き継ぎ中 · {0} · {1} · {2}'
    bannerLive    = '稼働'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = '収束'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  ko = @{
    armingLine   = '마우스/키보드/포커스를 사용합니다 · {0}'
    chordCancel  = '취소'
    chordMissing = '중단 키가 없습니다 -- 버튼을 사용하세요'
    activeLine   = '사용 중 · {0} · {1}초 / 최대 {2}초'
    injected     = '{0}자 입력됨'
    returned     = '반환됨: 커서가 복원되었습니다'
    chordActive  = '중단'
    btnCancel    = '취소'
    btnStop      = '중지'
    btnDone      = '완료'
    handoffLine  = '사용자가 조작 중입니다(에이전트 대기) · {0}'
    chordRelease = '반환'
    btnRelease   = '반환'
    settleLine   = '정리 중: 점유했던 것을 해제합니다'
    progressTitle = 'WPM · {0}단계 · {1}'
    stateRunning  = '실행 중'
    stateReturned = '반환됨'
    progressBody  = '{0}번 호출 · {1}초 · {2}자'
    progressDoneLine = '반환됨 · 총 {0}초'
    shapeRead     = '읽기'
    shapeWrite    = '창 조작'
    shapeTakeover = '실제 커서'
    actionOther   = '어떤 동작'
    bannerLine    = '인계 중 · {0} · {1} · {2}'
    bannerLive    = '가동'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = '정리'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  fr = @{
    armingLine   = 'Utilisation imminente de votre souris/clavier/focus · {0}'
    chordCancel  = 'pour annuler'
    chordMissing = 'Aucune touche d''interruption -- utilisez le bouton'
    activeLine   = 'En cours · {0} · {1}s sur {2}s'
    injected     = '{0} caractères injectés'
    returned     = 'Rendu : le curseur est revenu'
    chordActive  = 'pour interrompre'
    btnCancel    = 'Annuler'
    btnStop      = 'Arrêter'
    btnDone      = 'Terminé'
    handoffLine  = 'Vous avez la main -- l''agent attend · {0}'
    chordRelease = 'pour rendre la main'
    btnRelease   = 'Rendre'
    settleLine   = 'Retour en cours : liberation de ce qui etait tenu'
    progressTitle = 'WPM · étape {0} · {1}'
    stateRunning  = 'en cours'
    stateReturned = 'rendu'
    progressBody  = '{0} appels · {1}s · {2} car.'
    progressDoneLine = 'Rendu · {0}s au total'
    shapeRead     = 'lecture'
    shapeWrite    = 'action sur une fenêtre'
    shapeTakeover = 'vrai curseur'
    actionOther   = 'une action'
    bannerLine    = 'Prise en main · {0} · {1} · {2}'
    bannerLive    = 'actif'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'retour'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  de = @{
    armingLine   = 'Maus/Tastatur/Fokus wird gleich benutzt · {0}'
    chordCancel  = 'zum Abbrechen'
    chordMissing = 'Keine Abbruchtaste verfügbar -- bitte die Schaltfläche nutzen'
    activeLine   = 'In Benutzung · {0} · {1}s von {2}s'
    injected     = '{0} Zeichen eingefügt'
    returned     = 'Zurückgegeben: der Cursor ist wieder da'
    chordActive  = 'zum Unterbrechen'
    btnCancel    = 'Abbrechen'
    btnStop      = 'Stopp'
    btnDone      = 'Fertig'
    handoffLine  = 'Sie steuern den Desktop -- der Agent wartet · {0}'
    chordRelease = 'zum Zurückgeben'
    btnRelease   = 'Zurückgeben'
    settleLine   = 'Wird zurueckgegeben: Freigabe des Gehaltenen'
    progressTitle = 'WPM · Schritt {0} · {1}'
    stateRunning  = 'läuft'
    stateReturned = 'zurückgegeben'
    progressBody  = '{0} Aufrufe · {1}s · {2} Zeichen'
    progressDoneLine = 'Zurückgegeben · {0}s gesamt'
    shapeRead     = 'Lesen'
    shapeWrite    = 'Fensteraktion'
    shapeTakeover = 'echter Zeiger'
    actionOther   = 'eine Aktion'
    bannerLine    = 'Übernahme · {0} · {1} · {2}'
    bannerLive    = 'aktiv'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'Rueckgabe'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  it = @{
    armingLine   = 'Sto per usare mouse/tastiera/focus · {0}'
    chordCancel  = 'per annullare'
    chordMissing = 'Nessun tasto di interruzione -- usa il pulsante'
    activeLine   = 'In uso · {0} · {1}s su {2}s'
    injected     = '{0} caratteri inseriti'
    returned     = 'Restituito: il cursore è tornato'
    chordActive  = 'per interrompere'
    btnCancel    = 'Annulla'
    btnStop      = 'Ferma'
    btnDone      = 'Fatto'
    handoffLine  = 'Stai controllando tu -- l''agente attende · {0}'
    chordRelease = 'per restituire'
    btnRelease   = 'Restituisci'
    settleLine   = 'Rilascio in corso: libero cio che era tenuto'
    progressTitle = 'WPM · passo {0} · {1}'
    stateRunning  = 'in corso'
    stateReturned = 'restituito'
    progressBody  = '{0} chiamate · {1}s · {2} caratteri'
    progressDoneLine = 'Restituito · {0}s in totale'
    shapeRead     = 'lettura'
    shapeWrite    = 'azione su una finestra'
    shapeTakeover = 'puntatore reale'
    actionOther   = 'un''azione'
    bannerLine    = 'Presa in carico · {0} · {1} · {2}'
    bannerLive    = 'attivo'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'rilascio'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  es = @{
    armingLine   = 'A punto de usar tu ratón/teclado/enfoque · {0}'
    chordCancel  = 'para cancelar'
    chordMissing = 'No hay tecla de interrupción -- usa el botón'
    activeLine   = 'En uso · {0} · {1}s de {2}s'
    injected     = '{0} caracteres inyectados'
    returned     = 'Devuelto: el cursor ha vuelto'
    chordActive  = 'para interrumpir'
    btnCancel    = 'Cancelar'
    btnStop      = 'Detener'
    btnDone      = 'Hecho'
    handoffLine  = 'Tú controlas el escritorio -- el agente espera · {0}'
    chordRelease = 'para devolver'
    btnRelease   = 'Devolver'
    settleLine   = 'Cerrando: liberando lo que se retenia'
    progressTitle = 'WPM · paso {0} · {1}'
    stateRunning  = 'en curso'
    stateReturned = 'devuelto'
    progressBody  = '{0} llamadas · {1}s · {2} caracteres'
    progressDoneLine = 'Devuelto · {0}s en total'
    shapeRead     = 'lectura'
    shapeWrite    = 'acción sobre una ventana'
    shapeTakeover = 'cursor real'
    actionOther   = 'una acción'
    bannerLine    = 'Toma de control · {0} · {1} · {2}'
    bannerLive    = 'activo'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'cierre'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  pt = @{
    armingLine   = 'Prestes a usar seu mouse/teclado/foco · {0}'
    chordCancel  = 'para cancelar'
    chordMissing = 'Nenhuma tecla de interrupção -- use o botão'
    activeLine   = 'Em uso · {0} · {1}s de {2}s'
    injected     = '{0} caracteres injetados'
    returned     = 'Devolvido: o cursor voltou'
    chordActive  = 'para interromper'
    btnCancel    = 'Cancelar'
    btnStop      = 'Parar'
    btnDone      = 'Concluído'
    handoffLine  = 'Você está no controle -- o agente aguarda · {0}'
    chordRelease = 'para devolver'
    btnRelease   = 'Devolver'
    settleLine   = 'Encerrando: liberando o que estava retido'
    progressTitle = 'WPM · passo {0} · {1}'
    stateRunning  = 'em execução'
    stateReturned = 'devolvido'
    progressBody  = '{0} chamadas · {1}s · {2} caracteres'
    progressDoneLine = 'Devolvido · {0}s no total'
    shapeRead     = 'leitura'
    shapeWrite    = 'ação numa janela'
    shapeTakeover = 'cursor real'
    actionOther   = 'uma ação'
    bannerLine    = 'Assumindo · {0} · {1} · {2}'
    bannerLive    = 'ativo'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'encerrando'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
  ru = @{
    armingLine   = 'Сейчас будут использованы мышь/клавиатура/фокус · {0}'
    chordCancel  = 'чтобы отменить'
    chordMissing = 'Клавиша прерывания недоступна -- используйте кнопку'
    activeLine   = 'Используется · {0} · {1}с из {2}с'
    injected     = 'Введено символов: {0}'
    returned     = 'Возвращено: курсор на месте'
    chordActive  = 'чтобы прервать'
    btnCancel    = 'Отмена'
    btnStop      = 'Стоп'
    btnDone      = 'Готово'
    handoffLine  = 'Вы управляете рабочим столом -- агент ждёт · {0}'
    chordRelease = 'чтобы вернуть'
    btnRelease   = 'Вернуть'
    settleLine   = 'Завершение: освобождаю удерживаемое'
    progressTitle = 'WPM · шаг {0} · {1}'
    stateRunning  = 'выполняется'
    stateReturned = 'возвращено'
    progressBody  = '{0} вызовов · {1}с · {2} символов'
    progressDoneLine = 'Возвращено · всего {0}с'
    shapeRead     = 'чтение'
    shapeWrite    = 'действие с окном'
    shapeTakeover = 'настоящий курсор'
    actionOther   = 'действие'
    bannerLine    = 'Перехват · {0} · {1} · {2}'
    bannerLive    = 'активно'
    stateThinking = 'thinking'
    stateActing   = 'acting'
    stateHandoff  = 'handoff'
    stateSettle   = 'завершение'
    statePreparing= 'preparing'
    statePaused   = 'paused'
    stateFlash    = 'flash'
  }
}

$script:WpmHudLangs = @('en', 'zh', 'ja', 'ko', 'fr', 'de', 'it', 'es', 'pt', 'ru')

# Resolve a language tag to one of the ten, by PRIMARY SUBTAG. 'zh-CN' -> 'zh', 'pt-BR' -> 'pt',
# 'en-US' -> 'en', 'xx' -> 'en'. The default is English rather than the system locale on purpose: a
# caller that has not told us what the interface language is gets the language the code is written in,
# not a guess about the desktop -- guessing is how a Japanese desktop gets German.
function Resolve-WpmHudLang {
  param([string]$Lang)
  if ([string]::IsNullOrWhiteSpace($Lang)) { return 'en' }
  $primary = ([string]$Lang).Trim().ToLowerInvariant()
  $cut = $primary.IndexOfAny([char[]]@('-', '_'))
  if ($cut -ge 0) { $primary = $primary.Substring(0, $cut) }
  if ($script:WpmHudLangs -contains $primary) { return $primary }
  return 'en'
}

# THE WORD, OR THE KEY ITSELF. Returning the key when it is missing is deliberate: a half-loaded table
# then shows `armingLine` on screen, which is obviously broken, instead of falling back to English
# mid-sentence or (worse) to an empty label that looks like a layout bug.
function Get-WpmHudWord {
  param([string]$Lang, [string]$Key)
  $l = Resolve-WpmHudLang -Lang $Lang
  $table = $script:WpmHudStrings[$l]
  if ($table -and $table.ContainsKey($Key)) {
    $v = [string]$table[$Key]
    if (-not [string]::IsNullOrEmpty($v)) { return $v }
  }
  return [string]$Key
}
