import UIKit
import Capacitor
import Contacts
import ContactsUI

/// الواجهة الرئيسية: تسجّل إضافة «DaftarNative» الخاصة بالتطبيق
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DaftarNativePlugin())
    }
}

/// نسخة الآيفون من إضافة DaftarNative (مقابل DaftarNativePlugin.java في أندرويد)
/// تحفظ الملفات وتفتحها وتطبعها وتشاركها، وتختار جهة اتصال. لا تتصل بأي خادم.
@objc(DaftarNativePlugin)
public class DaftarNativePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, CNContactPickerDelegate, UIDocumentInteractionControllerDelegate {
    public let identifier = "DaftarNativePlugin"
    public let jsName = "DaftarNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "shareWhatsApp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveAs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "printPdf", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSecure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickContact", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "folderStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeToFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteInFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "driveAuth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "driveSignOut", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "driveUpload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "driveList", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "driveDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "driveDelete", returnType: CAPPluginReturnPromise),
    ]

    private var pendingCall: CAPPluginCall?
    private var pendingBytes: Int = 0
    private var docController: UIDocumentInteractionController?

    // MARK: - أدوات

    private func fileURL(_ path: String?) -> URL? {
        guard let p = path, !p.isEmpty else { return nil }
        var url: URL?
        if let r = p.range(of: "_capacitor_file_") {
            let rest = String(p[r.upperBound...])
            url = URL(fileURLWithPath: rest.removingPercentEncoding ?? rest)
        } else if p.hasPrefix("file://") {
            url = URL(string: p)
        } else if p.hasPrefix("/") {
            url = URL(fileURLWithPath: p)
        }
        guard let u = url, FileManager.default.fileExists(atPath: u.path) else { return nil }
        return u
    }

    private func fileSize(_ url: URL) -> Int {
        let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
        return (attrs?[.size] as? NSNumber)?.intValue ?? 0
    }

    private func show(_ vc: UIViewController) {
        guard let host = bridge?.viewController else { return }
        if let pop = vc.popoverPresentationController {
            pop.sourceView = host.view
            pop.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
            pop.permittedArrowDirections = []
        }
        host.present(vc, animated: true)
    }

    private func notAvailable(_ call: CAPPluginCall) {
        call.reject("هذه الميزة غير متاحة على الآيفون", "UNSUPPORTED")
    }

    // MARK: - واتساب والمشاركة

    /// على الآيفون لا يمكن إرسال ملف إلى محادثة محددة مباشرة: نفتح قائمة المشاركة ليختار واتساب،
    /// وإذا لم يوجد ملف نفتح محادثة واتساب بالنص.
    @objc func shareWhatsApp(_ call: CAPPluginCall) {
        let phone = (call.getString("phone") ?? "").filter { $0.isNumber }
        let text = call.getString("text") ?? ""
        var files: [URL] = []
        if let p = call.getString("path"), !p.isEmpty {
            guard let u = fileURL(p) else {
                call.reject("الملف غير موجود", "FILE_NOT_FOUND")
                return
            }
            files.append(u)
        }
        for item in call.getArray("paths") ?? [] {
            if let s = item as? String, let u = fileURL(s) { files.append(u) }
        }
        DispatchQueue.main.async {
            if files.isEmpty {
                var comps = URLComponents(string: "https://wa.me/\(phone)")
                if !text.isEmpty {
                    comps?.queryItems = [URLQueryItem(name: "text", value: text)]
                    // علامة + تصل إلى واتساب مسافةً إن لم تُرمَّز
                    let query = comps?.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
                    comps?.percentEncodedQuery = query
                }
                guard let url = comps?.url else {
                    call.reject("تعذر فتح واتساب", "ERROR")
                    return
                }
                UIApplication.shared.open(url, options: [:]) { ok in
                    if ok { call.resolve(["app": "whatsapp"]) } else { call.reject("تعذر فتح واتساب", "NOT_INSTALLED") }
                }
                return
            }
            var items: [Any] = files
            if !text.isEmpty { items.append(text) }
            let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
            vc.completionWithItemsHandler = { type, completed, _, error in
                if let e = error {
                    call.reject("تعذرت المشاركة: \(e.localizedDescription)", "ERROR")
                } else if completed {
                    call.resolve(["app": type?.rawValue ?? "share"])
                } else {
                    call.reject("تم الإلغاء", "CANCELED")
                }
            }
            self.show(vc)
        }
    }

    // MARK: - الحفظ في «الملفات» أو iCloud Drive

    @objc func saveAs(_ call: CAPPluginCall) {
        guard let src = fileURL(call.getString("path")) else {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND")
            return
        }
        let name = call.getString("fileName") ?? src.lastPathComponent
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID().uuidString)", isDirectory: true)
        let dst = dir.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: src, to: dst)
        } catch {
            call.reject("تعذر الحفظ: \(error.localizedDescription)", "WRITE_FAILED")
            return
        }
        let size = fileSize(dst)
        DispatchQueue.main.async {
            let picker = UIDocumentPickerViewController(forExporting: [dst], asCopy: true)
            picker.delegate = self
            self.pendingCall = call
            self.pendingBytes = size
            self.show(picker)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pendingCall else { return }
        pendingCall = nil
        call.resolve(["uri": urls.first?.absoluteString ?? "", "bytes": pendingBytes])
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pendingCall?.reject("تم الإلغاء", "CANCELED")
        pendingCall = nil
    }

    // MARK: - فتح ملف ومعاينته

    @objc func openFile(_ call: CAPPluginCall) {
        guard let url = fileURL(call.getString("path")) else {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND")
            return
        }
        DispatchQueue.main.async {
            let dc = UIDocumentInteractionController(url: url)
            dc.delegate = self
            self.docController = dc
            if dc.presentPreview(animated: true) {
                call.resolve()
                return
            }
            guard let host = self.bridge?.viewController else {
                call.reject("تعذر فتح الملف", "ERROR")
                return
            }
            let rect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
            if dc.presentOptionsMenu(from: rect, in: host.view, animated: true) {
                call.resolve()
            } else {
                call.reject("لا يوجد تطبيق على الجوال يفتح هذا النوع من الملفات", "NO_APP")
            }
        }
    }

    public func documentInteractionControllerViewControllerForPreview(_ controller: UIDocumentInteractionController) -> UIViewController {
        return bridge?.viewController ?? UIViewController()
    }

    // MARK: - الطباعة

    @objc func printPdf(_ call: CAPPluginCall) {
        guard let url = fileURL(call.getString("path")) else {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND")
            return
        }
        let jobName = call.getString("jobName") ?? "كشف حساب"
        DispatchQueue.main.async {
            guard UIPrintInteractionController.isPrintingAvailable else {
                call.reject("الطباعة غير متاحة على هذا الجوال", "NO_PRINT")
                return
            }
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = jobName
            let pc = UIPrintInteractionController.shared
            pc.printInfo = info
            pc.printingItem = url
            pc.present(animated: true) { _, completed, error in
                if let e = error {
                    call.reject("تعذرت الطباعة: \(e.localizedDescription)", "ERROR")
                } else {
                    call.resolve(["printed": completed])
                }
            }
        }
    }

    // MARK: - إخفاء المحتوى (يتولاه iOS عند تبديل التطبيقات)

    @objc func setSecure(_ call: CAPPluginCall) {
        call.resolve()
    }

    // MARK: - إعدادات التطبيق في الجوال (للسماح بالإشعارات بعد رفضها)

    @objc func openNotificationSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("تعذر فتح إعدادات الجوال", "SETTINGS_FAILED")
                return
            }
            UIApplication.shared.open(url, options: [:]) { _ in
                call.resolve()
            }
        }
    }

    // MARK: - اختيار جهة اتصال (لا يحتاج إذنًا: يصل الاسم والرقم المختاران فقط)

    @objc func pickContact(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = CNContactPickerViewController()
            picker.delegate = self
            picker.displayedPropertyKeys = [CNContactPhoneNumbersKey]
            self.pendingCall = call
            self.show(picker)
        }
    }

    public func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
        guard let call = pendingCall else { return }
        pendingCall = nil
        let name = CNContactFormatter.string(from: contact, style: .fullName) ?? ""
        let phone = contact.phoneNumbers.first?.value.stringValue ?? ""
        call.resolve(["name": name, "phone": phone])
    }

    public func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
        pendingCall?.reject("تم الإلغاء", "CANCELED")
        pendingCall = nil
    }

    // MARK: - غير متاح على الآيفون في هذه النسخة (المجلد التلقائي و Google Drive)

    @objc func pickFolder(_ call: CAPPluginCall) { notAvailable(call) }
    @objc func folderStatus(_ call: CAPPluginCall) { call.resolve(["ok": false]) }
    @objc func writeToFolder(_ call: CAPPluginCall) { notAvailable(call) }
    @objc func listFolder(_ call: CAPPluginCall) { call.resolve(["files": []]) }
    @objc func deleteInFolder(_ call: CAPPluginCall) { notAvailable(call) }
    @objc func driveAuth(_ call: CAPPluginCall) { notAvailable(call) }
    @objc func driveSignOut(_ call: CAPPluginCall) { call.resolve() }
    @objc func driveUpload(_ call: CAPPluginCall) { notAvailable(call) }
    @objc func driveList(_ call: CAPPluginCall) { call.resolve(["files": []]) }
    @objc func driveDownload(_ call: CAPPluginCall) { notAvailable(call) }
    @objc func driveDelete(_ call: CAPPluginCall) { notAvailable(call) }
}
