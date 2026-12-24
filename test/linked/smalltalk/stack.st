Class { #name : 'Stack', #superclass : 'Object', #instVars : [ 'items' ] }
Stack >> initialize [ items := OrderedCollection new ]
Stack >> push: x [ items addLast: x. ^ x ]
Stack >> pop [ ^ items removeLast ]
Stack >> size [ ^ items size ]
Stack >> at: i ifAbsent: default [ ^ i <= items size ifTrue: [ items at: i ] ifFalse: [ default ] ]
Stack >> at: i put: x [ ^ items at: i put: x ]
