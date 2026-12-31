import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Zeigt status.json des Agenten; die Logik steckt vollständig im Dienst.
BarWidget {
  id: root
  moduleName: "rubenvitt.worktime"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // recording | idle | paused | error | stopped
  property string agentState: "stopped"
  property int pending: 0
  property string problem: ""
  property string version: ""
  property string updateStatus: ""

  readonly property var icons: ({ recording: "󰅐", idle: "󰅐", paused: "󰏦", error: "󰗎", stopped: "󱡦" })

  function parse(content) {
    var data
    try { data = JSON.parse(content) } catch (e) { return }
    if (!data || icons[data.state] === undefined) return
    agentState = data.state
    pending = Math.max(0, Number(data.pending) || 0)
    problem = String(data.error || "").slice(0, 200)
    version = String(data.version || "").slice(0, 40)
    updateStatus = String(data.update || "").slice(0, 200)
  }

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  FileView {
    id: statusFile
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/r-worktime-agent/status.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.parse(text())
    onLoadFailed: root.agentState = "stopped"
  }

  // Beim Anmelden gibt es den Ordner des Agenten oft noch nicht, dann greift die Überwachung nicht
  Timer {
    interval: 5000
    repeat: true
    running: root.agentState === "stopped"
    onTriggered: statusFile.reload()
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.icons[root.agentState]
    active: root.agentState === "error"
    opacity: root.agentState === "recording" || root.agentState === "error" ? 1 : 0.6
    tooltipText: {
      var lines = [strings.t(root.agentState)]
      if (root.agentState !== "stopped") {
        if (root.problem) lines.push(root.problem)
        if (root.pending > 0) lines.push(strings.tn("pending", root.pending).arg(Commons.I18n.formatNumber(root.pending)))
        if (root.version) lines.push(strings.t("version").arg(root.version))
        if (root.updateStatus) lines.push(strings.t("update").arg(root.updateStatus))
      }
      return lines.join("\n")
    }
    onPressed: function(mouseButton) {
      if (root.agentState === "stopped") root.bar.run("systemctl --user start r-worktime-agent.service")
      else root.bar.run("$HOME/.local/bin/r-worktime-agent toggle")
    }
  }
}
