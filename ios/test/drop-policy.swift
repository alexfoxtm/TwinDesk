// TwinDesk — GPL-3.0, see LICENSE.
import Foundation

@main
enum TestDropPolicy {
    static func main() {
        let item: [String: Any] = ["id": "message-123", "from": "other-phone", "to": "ipad", "at": 1_800_000_000_000]
        precondition(DropPolicy.header(item, me: "ipad")?.from == "other-phone")
        precondition(DropPolicy.maySelect("mac", members: ["mac"]))
        precondition(DropPolicy.maySelect("*", members: []))
        precondition(DropPolicy.mayAnswer(author: "ipad", me: "ipad"))
        precondition(!DropPolicy.mayAnswer(author: "other-phone", me: "ipad"))
        print("Drop policy: valid relayed incoming items, explicit recipients and own history accepted")

        var wrongRecipient = item
        wrongRecipient["to"] = "another-device"
        var invalidID = item
        invalidID["from"] = "phone\n"
        var invalidTime = item
        invalidTime["at"] = true
        precondition(DropPolicy.header(wrongRecipient, me: "ipad") == nil)
        precondition(DropPolicy.header(invalidID, me: "ipad") == nil)
        precondition(DropPolicy.header(invalidTime, me: "ipad") == nil)
        precondition(!DropPolicy.maySelect("", members: ["mac"]))
        precondition(!DropPolicy.maySelect("retired-mac", members: ["mac"]))
        print("Drop policy: wrong recipient, malformed origin, invalid time and unknown choice refused")
    }
}
