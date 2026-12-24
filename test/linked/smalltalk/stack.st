Class { #name : 'Stack', #superclass : 'Object', #instVars : [ 'items' ] }
Stack >> initialize [ items := OrderedCollection new ]
Stack >> push: x [ items addLast: x. ^ x ]
Stack >> pop [ ^ items removeLast ]
Stack >> size [ ^ items size ]
