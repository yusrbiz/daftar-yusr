// خلية بتنسيق خاص داخل جداول المستندات: لا تُقبل إلا مما يبنيه التطبيق نفسه،
// فالرمز (Symbol) لا يمكن أن يأتي من ملف بيانات مسترجَع
export const RAW = Symbol('rawHTML');
export const rawCell = (html) => ({ [RAW]: html });
