Class { #name : 'Mailbox', #superclass : 'Object', #instVars : [ 'letters', 'closed' ] }
Mailbox >> initialize [ letters := SharedQueue new. closed := false ]
Mailbox >> put: x [ letters nextPut: x. ^ x ]
Mailbox >> take [ ^ letters next ]
Mailbox >> takeOrFail [ ^ [ (letters nextWithin: 1 second) ifNil: [ self error: 'no letters' ] ] ensure: [ closed := true ] ]
Mailbox >> isClosed [ ^ closed ]
