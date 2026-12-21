import XCTest

/// جولة في «دفتر الديون والمصاريف YUSR» لتسجيل فيديو المراجعة. كل خطوة متسامحة: إن لم يوجد العنصر تُتخطى.
final class ReviewTour: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.yaserh.daftar")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func pause(_ s: Double) { Thread.sleep(forTimeInterval: s) }

    func dismissSystemAlerts() {
        for label in ["Allow", "Allow While Using App", "OK"] {
            let b = springboard.buttons[label]
            if b.exists { b.tap(); pause(0.8) }
        }
    }

    /// يبحث داخل صفحة التطبيق فقط (لا أزرار لوحة المفاتيح ولا شريطها)
    func find(_ text: String) -> XCUIElement? {
        let web = app.webViews.firstMatch
        let root: XCUIElement = web.exists ? web : app
        let exact = NSPredicate(format: "label ==[c] %@", text)
        let starts = NSPredicate(format: "label BEGINSWITH[c] %@", text)
        for p in [exact, starts] {
            for type in [XCUIElement.ElementType.button, .link, .staticText] {
                let e = root.descendants(matching: type).matching(p).firstMatch
                if e.exists { return e }
            }
        }
        return nil
    }

    func hideKeyboard() {
        for label in ["Done", "تم"] {
            let b = app.toolbars.buttons[label]
            if b.exists { b.tap(); pause(1.0); return }
        }
        if app.keyboards.count > 0 {
            let d = app.buttons["Done"]
            if d.exists { d.tap(); pause(1.0) }
        }
        print("REVIEW: keyboard \(app.keyboards.count > 0 ? "still shown" : "hidden")")
    }

    func waitFor(_ texts: [String], timeout: Double) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            for t in texts { if find(t) != nil { return } }
            pause(0.5)
        }
    }

    @discardableResult
    func tap(_ text: String, wait: Double = 8, after: Double = 2.0) -> Bool {
        let deadline = Date().addingTimeInterval(wait)
        while Date() < deadline {
            dismissSystemAlerts()
            if let e = find(text) {
                if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
                print("REVIEW: tapped \(text)")
                pause(after)
                return true
            }
            pause(0.4)
        }
        print("REVIEW: not found \(text)")
        return false
    }

    func scrollDownUp() {
        app.swipeUp(); pause(1.6)
        app.swipeUp(); pause(1.6)
        app.swipeDown(); pause(1.0)
        app.swipeDown(); pause(1.2)
    }

    func testTour() {
        continueAfterFailure = true
        app.launch()
        waitFor(["ابدأ", "Start"], timeout: 60)
        pause(2)
        dismissSystemAlerts()

        // أول تشغيل: اللغة الإنجليزية للمراجِع، ثم البداية، اسم المحل، العملات، القفل
        tap("English", wait: 10, after: 2.5)
        if !tap("Start", wait: 5, after: 2) { tap("ابدأ", wait: 3, after: 2) }
        let field = app.textFields.firstMatch
        if field.waitForExistence(timeout: 6) {
            field.tap(); pause(0.8)
            field.typeText("Al Amana Store"); pause(1.2)
            hideKeyboard()
        }
        tap("Next", after: 2)
        tap("Next", after: 2)
        if !tap("Skip for now", wait: 4, after: 3) { tap("Start", wait: 4, after: 3) }
        dismissSystemAlerts()

        // الرئيسية مع بيانات تجريبية
        tap("Try with sample data", after: 4)
        scrollDownUp()

        // العملاء ← عميل ← حركة جديدة ← كشف حساب
        tap("Customers", after: 3)
        tap("Mohammed Al-Ali (sample)", after: 3)
        scrollDownUp()
        if tap("Debt", wait: 5, after: 2.5) {
            let amount = app.textFields.firstMatch
            if amount.waitForExistence(timeout: 4) {
                amount.tap(); pause(0.8)
                amount.typeText("250"); pause(1.5)
                hideKeyboard()
            }
            if !tap("Save", wait: 5, after: 3) { tap("Close", wait: 2) }
        }
        tap("Account statement", after: 4)
        scrollDownUp()
        tap("Back", wait: 4, after: 2)
        tap("Back", wait: 4, after: 2)

        // الموردون والمصاريف والمزيد
        tap("Suppliers", after: 3)
        tap("Al-Noor Trading (sample)", after: 3)
        tap("Back", wait: 4, after: 2)
        tap("Expenses", wait: 4, after: 3)
        scrollDownUp()
        tap("More", after: 3)
        scrollDownUp()
        tap("Home", after: 4)
        pause(2)
    }
}
