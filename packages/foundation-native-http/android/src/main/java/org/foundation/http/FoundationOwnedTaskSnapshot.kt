package org.foundation.http

/** The native task-map lock must protect capture and isCurrent checks. The
 * snapshot owns object references, never a scope lookup performed after rebind. */
internal object FoundationOwnedTaskSnapshot {
 fun <T:Any> capture(tasks:Collection<T>,cancel:(T)->Unit):()->Unit {
  val captured=tasks.toList()
  return {for(task in captured)cancel(task)}
 }
 fun <T:Any> isCurrent(tasks:Map<String,T>,id:String,task:T):Boolean=tasks[id]===task
}
